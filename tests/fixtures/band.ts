// Scripted GATT peer exercising the real transport/client; no physical band is emulated at radio level.
import {
  CobsStream,
  cobsEncode,
  concat,
  crc16,
  frame,
  parseFrame,
  Reader,
  Writer,
  type Packet,
} from "../../src/garmin/binary";
import {
  bytesAt,
  numberAt,
  pBytes,
  pNumber,
  pText,
  proto,
} from "../../src/garmin/protobuf";
import {
  readSettings,
  writeSettings,
  type BandAlarm,
} from "../../src/garmin/fit";
import {
  ML_SERVICE,
  type BluetoothAccess,
  type BandDevice,
  type Characteristic,
} from "../../src/garmin/transport";
export const initialAlarms: BandAlarm[] = [
  {
    id: "band-0",
    slot: 0,
    label: "Band alarm 1",
    time: "07:00",
    days: [0, 1, 2, 3, 4],
    enabled: true,
  },
];
class TestCharacteristic extends EventTarget implements Characteristic {
  value?: DataView;
  properties = { write: true, notify: true };
  startNotifications = async () => this;
  stopNotifications = async () => this;
  constructor(private receive: (bytes: Uint8Array) => Promise<void>) {
    super();
  }
  async writeValueWithResponse(bytes: Uint8Array) {
    await this.receive(bytes);
  }
  notify(bytes: Uint8Array) {
    const copy = bytes.slice();
    this.value = new DataView(copy.buffer);
    this.dispatchEvent(new Event("characteristicvaluechanged"));
  }
}
export class SimulatedBand implements BluetoothAccess {
  bytes = writeSettings(initialAlarms, new Date("2026-01-01T00:00:00Z"));
  writes = 0;
  dataWrites = 0;
  reads = 0;
  maxAtt = 0;
  rejectCreate = false;
  rejectFinal = false;
  ignoreUpload = false;
  disconnectOnData = false;
  corruptRead = false;
  reliable = false;
  wrongClient = false;
  sent: Packet[] = [];
  private requestFragments = new Map<number, Uint8Array>();
  private incoming = new CobsStream();
  private upload = new Uint8Array(0);
  private offset = 0;
  private crc = 0;
  private rx = new TestCharacteristic(async () => {});
  private tx = new TestCharacteristic((bytes) => this.receive(bytes));
  private server = {
    connected: false,
    connect: async () => {
      this.server.connected = true;
      return this.server;
    },
    disconnect: () => {
      this.server.connected = false;
    },
    getPrimaryService: async (uuid: string) => {
      if (uuid !== ML_SERVICE) throw Error("Wrong service");
      return {
        getCharacteristic: async (uuid: string) => {
          if (uuid.startsWith("6a4e2810")) return this.rx;
          if (uuid.startsWith("6a4e2820")) return this.tx;
          throw new DOMException("Missing characteristic", "NotFoundError");
        },
      };
    },
  };
  readonly device: BandDevice = Object.assign(new EventTarget(), {
    id: "test-band",
    name: "CIRQA Smart Band",
    gatt: this.server,
  });
  requestDevice = async (
    options: Parameters<BluetoothAccess["requestDevice"]>[0],
  ) => {
    if (options.filters[0].name !== "CIRQA Smart Band")
      throw Error("Wrong name filter");
    return this.device;
  };
  disconnect() {
    this.server.connected = false;
    this.device.dispatchEvent(new Event("gattserverdisconnected"));
  }
  private management(type: number, service = 0, handle = 0, status = 0) {
    const b = new Writer()
      .u8(0)
      .u8(type)
      .u32(this.wrongClient ? 99 : 2)
      .u32(0)
      .u16(service);
    if (type === 1)
      b.u8(status)
        .u8(handle)
        .u8(this.reliable ? 2 : 0);
    if (type === 3) b.u8(handle).u8(status);
    this.rx.notify(b.data);
  }
  private send(id: number, body = new Uint8Array(0)) {
    const bytes = cobsEncode(frame(id, body));
    for (let i = 0; i < bytes.length; i += 19)
      this.rx.notify(concat(Uint8Array.of(1), bytes.slice(i, i + 19)));
  }
  private ack(id: number, tail = new Uint8Array(0), status = 0) {
    this.send(5000, new Writer().u16(id).u8(status).raw(tail).data);
  }
  private async receive(bytes: Uint8Array) {
    this.maxAtt = Math.max(this.maxAtt, bytes.length);
    if (bytes.length > 20) throw Error("ATT payload exceeds minimum MTU");
    if (bytes[0] === 0) {
      const r = new Reader(bytes.slice(1));
      const type = r.u8();
      r.u32();
      r.u32();
      const service = r.u16();
      if (type === 5) this.management(6);
      if (type === 0) {
        this.management(1, service, service === 1 ? 1 : 2);
        if (service === 1) {
          this.send(
            5024,
            new Writer()
              .u16(150)
              .u16(4242)
              .u32(42)
              .u16(520)
              .u16(512)
              .string("CIRQA Smart Band")
              .string("Garmin")
              .string("CIRQA").data,
          );
          this.send(5050, Uint8Array.of(1, 0x29));
        }
      }
      return;
    }
    if (bytes[0] === 2) {
      const payload = bytes.slice(1);
      if (payload.length !== 6 || payload[0] !== 0 || payload[1] !== 0)
        throw Error("Invalid pipe control");
      this.reads++;
      this.rx.notify(Uint8Array.of(2, 0, 0, 0));
      let file = this.bytes.slice();
      if (this.corruptRead) file[file.length - 1] ^= 1;
      const compressed = new Uint8Array(
        await new Response(
          new Blob([file])
            .stream()
            .pipeThrough(new CompressionStream("deflate")),
        ).arrayBuffer(),
      );
      for (let i = 0; i < compressed.length; i += 19)
        this.rx.notify(concat(Uint8Array.of(2), compressed.slice(i, i + 19)));
      this.management(3, 0x2018, 2);
      return;
    }
    if (bytes[0] !== 1) throw Error("Unknown handle");
    for (const message of this.incoming.push(bytes.slice(1))) {
      const packet = parseFrame(message);
      this.sent.push(packet);
      await this.handle(packet);
    }
  }
  private async handle({ id, body }: Packet) {
    const r = new Reader(body);
    if (id === 5000) return;
    if (id === 5050) {
      this.ack(id);
      return;
    }
    if (id === 5031) {
      this.ack(id, new Writer().u8(1).u8(128).u8(2).string("Settings").data);
      return;
    }
    if (id === 5030) {
      if (
        body[0] === 0 &&
        !this.ignoreUpload &&
        this.offset === this.upload.length &&
        this.upload.length
      ) {
        readSettings(this.upload);
        this.bytes = this.upload.slice();
      }
      this.ack(id);
      return;
    }
    if (id === 5043) {
      const request = r.u16(),
        offset = r.u32(),
        total = r.u32(),
        length = r.u32();
      const data = r.take(length);
      const old = this.requestFragments.get(request) ?? new Uint8Array(0);
      if (old.length !== offset) throw Error("Wrong protobuf offset");
      const all = concat(old, data);
      this.requestFragments.set(request, all);
      this.ack(
        id,
        total === length
          ? new Uint8Array(0)
          : new Writer().u16(request).u32(offset).u8(0).u8(0).data,
      );
      if (all.length === total) {
        this.requestFragments.delete(request);
        const root = proto(all);
        const service = proto(bytesAt(root, 43)!);
        let response: Uint8Array;
        if (bytesAt(service, 9)) {
          const item = concat(
            pBytes(1, pNumber(1, 42)),
            pBytes(
              2,
              concat(pNumber(1, 0), pText(2, "Settings"), pNumber(3, 1)),
            ),
            pNumber(3, this.bytes.length),
            pNumber(7, 1),
          );
          response = pBytes(
            43,
            pBytes(10, concat(pNumber(1, 0), pBytes(4, item))),
          );
        } else if (bytesAt(service, 1)) {
          response = pBytes(
            43,
            pBytes(2, concat(pNumber(1, 0), pNumber(2, 0), pNumber(3, 8))),
          );
        } else throw Error("Unexpected FileAccess request");
        // Fragment all responses into two chunks to exercise reassembly.
        const cut = Math.ceil(response.length / 2);
        for (let at = 0; at < response.length; at += cut) {
          const part = response.slice(at, at + cut);
          this.send(
            5044,
            new Writer()
              .u16(request)
              .u32(at)
              .u32(response.length)
              .u32(part.length)
              .raw(part).data,
          );
        }
      }
      return;
    }
    if (id === 5005) {
      this.writes++;
      const length = r.u32();
      if (r.u8() !== 128 || r.u8() !== 2) throw Error("Wrong upload type");
      this.upload = new Uint8Array(length);
      this.offset = 0;
      this.crc = 0;
      this.ack(
        id,
        new Writer()
          .u8(this.rejectCreate ? 2 : 0)
          .u16(7)
          .u8(128)
          .u8(2)
          .u16(1).data,
      );
      return;
    }
    if (id === 5003) {
      if (
        r.u16() !== 7 ||
        r.u32() !== this.upload.length ||
        r.u32() !== 0 ||
        r.u16() !== 0
      )
        throw Error("Wrong upload request");
      this.ack(
        id,
        new Writer().u8(0).u32(0).u32(this.upload.length).u16(0).data,
      );
      return;
    }
    if (id === 5004) {
      this.dataWrites++;
      if (this.disconnectOnData) {
        this.disconnect();
        return;
      }
      r.u8();
      const crc = r.u16();
      const offset = r.u32();
      const bytes = r.take(r.remaining);
      if (offset !== this.offset || crc16(bytes, this.crc) !== crc)
        throw Error("Incorrect upload CRC/offset");
      this.upload.set(bytes, offset);
      this.offset += bytes.length;
      this.crc = crc;
      this.ack(
        id,
        new Writer()
          .u8(this.rejectFinal && this.offset === this.upload.length ? 2 : 0)
          .u32(this.offset).data,
      );
      return;
    }
    throw Error(`Unexpected outgoing command ${id}`);
  }
}
