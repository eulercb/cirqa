// SPDX-License-Identifier: AGPL-3.0-or-later
// Garmin ML/GFDI adaptation; see THIRD_PARTY_NOTICES.md.
import {
  CobsStream,
  cobsEncode,
  concat,
  frame,
  parseFrame,
  Reader,
  Writer,
  type Packet,
} from "./binary";
export const ML_SERVICE = "6a4e2800-667b-11e3-949a-0800200c9a66";
const uuid = (n: number) => `6a4e${n.toString(16)}-667b-11e3-949a-0800200c9a66`;
export interface Characteristic extends EventTarget {
  value?: DataView;
  properties: {
    write?: boolean;
    writeWithoutResponse?: boolean;
    notify?: boolean;
    indicate?: boolean;
  };
  startNotifications(): Promise<unknown>;
  stopNotifications(): Promise<unknown>;
  writeValueWithResponse?(value: Uint8Array): Promise<void>;
  writeValueWithoutResponse?(value: Uint8Array): Promise<void>;
}
export interface GattService {
  getCharacteristic(uuid: string): Promise<Characteristic>;
}
export interface GattServer {
  connected: boolean;
  connect(): Promise<GattServer>;
  disconnect(): void;
  getPrimaryService(uuid: string): Promise<GattService>;
}
export interface BandDevice extends EventTarget {
  id: string;
  name?: string;
  gatt?: GattServer;
}
export interface BluetoothAccess {
  getDevices?(): Promise<BandDevice[]>;
  requestDevice(options: {
    filters: { name: string }[];
    optionalServices: string[];
  }): Promise<BandDevice>;
}
export type LinkEvent =
  | { kind: "packet"; packet: Packet }
  | {
      kind: "management";
      type: number;
      service: number;
      handle: number;
      status: number;
    }
  | { kind: "closed"; error: Error };
export class Events<T> {
  private listeners = new Set<(event: T) => void>();
  private pending = new Set<(e: Error) => void>();
  listen(callback: (event: T) => void) {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }
  emit(event: T) {
    for (const callback of [...this.listeners]) callback(event);
  }
  wait(predicate: (event: T) => boolean, timeout = 15000): Promise<T> {
    const promise = new Promise<T>((resolve, reject) => {
      const stop = this.listen((event) => {
        if (predicate(event)) {
          cleanup();
          resolve(event);
        }
      });
      const timer = setTimeout(() => {
        cleanup();
        reject(
          Error(
            "Band response timed out. Reconnect and read alarms before retrying.",
          ),
        );
      }, timeout);
      const fail = (e: Error) => {
        cleanup();
        reject(e);
      };
      const cleanup = () => {
        clearTimeout(timer);
        stop();
        this.pending.delete(fail);
      };
      this.pending.add(fail);
    });
    void promise.catch(() => {});
    return promise;
  }
  fail(error: Error) {
    for (const reject of [...this.pending]) reject(error);
  }
}
export class GarminLink {
  readonly events = new Events<LinkEvent>();
  device?: BandDevice;
  private tx?: Characteristic;
  private rx?: Characteristic;
  private closed = true;
  private writes: Promise<void> = Promise.resolve();
  private incoming: Promise<void> = Promise.resolve();
  private handles = new Map<number, number>();
  private stream = new CobsStream();
  onPacket?: (packet: Packet) => Promise<void>;
  private changed = (event: Event) => {
    const value = (event.target as unknown as Characteristic).value;
    if (!value) return;
    const bytes = new Uint8Array(
      value.buffer,
      value.byteOffset,
      value.byteLength,
    ).slice();
    this.incoming = this.incoming
      .then(() => this.receive(bytes))
      .catch((error) => this.fail(error));
  };
  private disconnected = () =>
    this.fail(
      Error("Band disconnected. Read alarms again before making changes."),
    );
  get connected() {
    return !this.closed && !!this.device?.gatt?.connected;
  }
  get id() {
    return this.device?.id ?? "";
  }
  async connect(bluetooth: BluetoothAccess, permittedDevice?: BandDevice) {
    if (this.device) this.disconnect();
    // Called directly from the user's click to preserve browser Bluetooth activation.
    const device =
      permittedDevice ??
      (await bluetooth.requestDevice({
        filters: [{ name: "CIRQA Smart Band" }],
        optionalServices: [ML_SERVICE],
      }));
    this.device = device;
    this.closed = false;
    this.writes = Promise.resolve();
    this.incoming = Promise.resolve();
    this.handles.clear();
    this.stream.reset();
    device.addEventListener("gattserverdisconnected", this.disconnected);
    try {
      if (!device.gatt)
        throw Error("No GATT server was provided by the browser");
      const server = await device.gatt.connect();
      const service = await server.getPrimaryService(ML_SERVICE);
      for (let i = 0; i < 5; i++) {
        let rx: Characteristic;
        try {
          rx = await service.getCharacteristic(uuid(0x2810 + i));
        } catch (error) {
          if ((error as Error).name === "NotFoundError") continue;
          throw error;
        }
        let tx: Characteristic;
        try {
          tx = await service.getCharacteristic(uuid(0x2820 + i));
        } catch (error) {
          if ((error as Error).name !== "NotFoundError") throw error;
          tx = rx;
        }
        if (
          (tx.properties.write || tx.properties.writeWithoutResponse) &&
          (rx.properties.notify || rx.properties.indicate)
        ) {
          this.rx = rx;
          this.tx = tx;
          break;
        }
      }
      if (!this.rx || !this.tx)
        throw Error("The band has no supported Garmin ML characteristics");
      this.rx.addEventListener("characteristicvaluechanged", this.changed);
      await this.rx.startNotifications();
      const closed = this.events.wait(
        (e) => e.kind === "management" && e.type === 6,
      );
      await this.write(this.management(5));
      await closed;
      await this.openService(1);
    } catch (error) {
      this.fail(error);
      throw error;
    }
  }
  private management(type: number, service = 0, handle = 0) {
    return new Writer().u8(0).u8(type).u32(2).u32(0).u16(service).u8(handle)
      .data;
  }
  async openService(service: number) {
    const response = this.events.wait(
      (e) => e.kind === "management" && e.type === 1 && e.service === service,
    );
    await this.write(this.management(0, service));
    const e = await response;
    if (e.kind !== "management" || e.status !== 0 || !e.handle)
      throw Error(`Band refused Garmin service ${service}`);
    return e.handle;
  }
  async closeService(service: number) {
    const handle = this.handles.get(service);
    if (handle) await this.write(this.management(2, service, handle));
  }
  async send(id: number, body = new Uint8Array(0)) {
    const handle = this.handles.get(1);
    if (!handle) throw Error("Garmin session is not open");
    await this.sendRaw(handle, cobsEncode(frame(id, body)));
  }
  async sendRaw(handle: number, payload: Uint8Array) {
    // 20-byte ATT payload works at the minimum BLE MTU; one byte belongs to ML.
    const packets: Uint8Array[] = [];
    for (let offset = 0; offset < payload.length; offset += 19)
      packets.push(
        concat(Uint8Array.of(handle), payload.slice(offset, offset + 19)),
      );
    const task = this.writes.then(async () => {
      for (const packet of packets) await this.writeNow(packet);
    });
    this.writes = task.catch(() => {});
    return task;
  }
  private write(bytes: Uint8Array) {
    const task = this.writes.then(() => this.writeNow(bytes));
    this.writes = task.catch(() => {});
    return task;
  }
  private async writeNow(bytes: Uint8Array) {
    if (!this.connected || !this.tx) throw Error("Band is not connected");
    if (this.tx.properties.write && this.tx.writeValueWithResponse)
      await this.tx.writeValueWithResponse(bytes);
    else if (
      this.tx.properties.writeWithoutResponse &&
      this.tx.writeValueWithoutResponse
    )
      await this.tx.writeValueWithoutResponse(bytes);
    else throw Error("Browser does not support the band write characteristic");
  }
  private async receive(bytes: Uint8Array) {
    if (this.closed || !bytes.length) return;
    const handle = bytes[0];
    if (handle === 0) {
      const r = new Reader(bytes.slice(1));
      const type = r.u8();
      if (r.u32() !== 2 || r.u32() !== 0) return;
      const service = r.remaining >= 2 ? r.u16() : 0;
      let status = 0,
        h = 0;
      if (type === 1) {
        status = r.u8();
        h = r.u8();
        const reliable = r.remaining ? r.u8() : 0;
        if (reliable !== 0)
          throw Error(
            "Band requires reliable ML, which this browser adapter does not support",
          );
        if (!status) this.handles.set(service, h);
      }
      if (type === 3) {
        h = r.u8();
        status = r.u8();
        this.handles.delete(service);
        if (service === 1) throw Error("Band closed its Garmin session");
      }
      if (type === 6) this.handles.clear();
      this.events.emit({
        kind: "management",
        type,
        service,
        handle: h,
        status,
      });
      return;
    }
    if (handle === this.handles.get(1)) {
      for (const data of this.stream.push(bytes.slice(1))) {
        const packet = parseFrame(data);
        await this.onPacket?.(packet);
        this.events.emit({ kind: "packet", packet });
      }
    } else {
      this.rawListeners.get(handle)?.(bytes.slice(1));
    }
  }
  readonly rawListeners = new Map<number, (bytes: Uint8Array) => void>();
  fail(error: unknown) {
    if (this.closed) return;
    const failure = error instanceof Error ? error : Error(String(error));
    this.closed = true;
    this.events.fail(failure);
    this.events.emit({ kind: "closed", error: failure });
    this.cleanup();
  }
  disconnect() {
    this.fail(Error("Disconnected from band"));
  }
  private cleanup() {
    this.rx?.removeEventListener("characteristicvaluechanged", this.changed);
    this.device?.removeEventListener(
      "gattserverdisconnected",
      this.disconnected,
    );
    this.device?.gatt?.disconnect();
    this.rx = undefined;
    this.tx = undefined;
    this.handles.clear();
    this.rawListeners.clear();
    this.stream.reset();
  }
}
