// SPDX-License-Identifier: AGPL-3.0-or-later
// Garmin protocol adaptation from Gadgetbridge; see THIRD_PARTY_NOTICES.md.
import { concat, crc16, Reader, Writer, type Packet } from "./binary";
import {
  bytesAt,
  numberAt,
  pBytes,
  pNumber,
  pText,
  proto,
  requiredBytes,
  type Proto,
} from "./protobuf";
import {
  Events,
  GarminLink,
  type BandDevice,
  type BluetoothAccess,
} from "./transport";
import { readSettings, type AlarmSnapshot } from "./fit";
const ACK = 5000,
  UPLOAD = 5003,
  DATA = 5004,
  CREATE = 5005,
  INFO = 5024,
  SYSTEM = 5030,
  TYPES = 5031,
  CONFIG = 5050,
  PB_REQUEST = 5043,
  PB_RESPONSE = 5044;
const MAX_FILE = 1024 * 1024;
export class GarminClient {
  readonly packets = new Events<Packet>();
  private protobufs = new Events<{ id: number; bytes: Uint8Array }>();
  private fragments = new Map<
    string,
    { total: number; offset: number; bytes: Uint8Array }
  >();
  private requestId = 0;
  private maxPacket = 512;
  private infoReceived = false;
  private configReceived = false;
  private typeName = "";
  private firmware = "";
  onDisconnect?: (error: Error) => void;
  constructor(readonly link = new GarminLink()) {
    link.onPacket = (packet) => this.receive(packet);
    link.events.listen((e) => {
      if (e.kind === "closed") {
        this.packets.fail(e.error);
        this.protobufs.fail(e.error);
        this.fragments.clear();
        this.onDisconnect?.(e.error);
      }
    });
  }
  get connected() {
    return this.link.connected;
  }
  get version() {
    return this.firmware;
  }
  async connect(bluetooth: BluetoothAccess, permittedDevice?: BandDevice) {
    this.infoReceived = false;
    this.configReceived = false;
    this.typeName = "";
    this.maxPacket = 512;
    this.fragments.clear();
    try {
      await this.link.connect(bluetooth, permittedDevice);
      if (!this.infoReceived || !this.configReceived) {
        await this.packets.wait(
          () => this.infoReceived && this.configReceived,
          30000,
        );
      }
      const types = await this.exchange(TYPES);
      const r = new Reader(types.body);
      r.u16();
      // Unsupported file-type discovery is not a failed session. FileAccess's
      // typed settings listing must still succeed before any write is allowed.
      if (r.u8() === 0) {
        const count = r.u8();
        for (let i = 0; i < count; i++) {
          const type = r.u8(),
            subtype = r.u8(),
            name = r.string();
          if (type === 128 && subtype === 2) this.typeName = name;
        }
      }
      await this.link.send(SYSTEM, Uint8Array.of(8, 0));
    } catch (error) {
      this.packets.fail(error instanceof Error ? error : Error(String(error)));
      this.disconnect();
      throw error;
    }
  }
  disconnect() {
    this.link.disconnect();
  }
  private async receive(packet: Packet) {
    const { id, body } = packet;
    const r = new Reader(body);
    if (id === INFO) {
      const protocol = r.u16();
      r.u16();
      r.u32();
      const sw = r.u16();
      const size = r.u16();
      if (size < 32 || size > 65535) throw Error("Invalid Garmin packet limit");
      this.maxPacket = Math.min(size, 4096);
      this.firmware = `${Math.floor(sw / 100)}.${String(sw % 100).padStart(2, "0")}`;
      const response = new Writer()
        .u16(INFO)
        .u8(0)
        .u16(150)
        .u16(65535)
        .u32(0xffffffff)
        .u16(100)
        .u16(4096)
        .string("CIRQA Web")
        .string("CIRQA")
        .string("Browser")
        .u8(Math.floor(protocol / 100) === 1 ? 1 : 0).data;
      await this.link.send(ACK, response);
      this.infoReceived = true;
    } else if (id === CONFIG) {
      const flags = r.take(r.u8());
      // Gadgetbridge disables FIT alarm management on devices with REALTIME_SETTINGS.
      if (flags.length > 11 && flags[11] & 16)
        throw Error(
          "This band requires Garmin realtime settings; FIT alarm writes are unavailable",
        );
      await this.ack(id);
      const ours = new Uint8Array(12);
      ours[0] = 0x29; // FIT link, sync, host-initiated sync
      ours[9] = 1 << 4; // MULTI_LINK_SERVICE (76)
      ours[11] = 1 << 2; // SYNC_2 (90)
      await this.link.send(CONFIG, concat(Uint8Array.of(ours.length), ours));
      this.configReceived = true;
    } else if (id >= 5101 && id <= 5112) {
      throw Error(
        "This firmware requires a secure Garmin application session that this adapter does not support. No alarms were changed.",
      );
    } else if (id === PB_REQUEST || id === PB_RESPONSE) {
      const request = r.u16(),
        offset = r.u32(),
        total = r.u32(),
        length = r.u32();
      const bytes = r.take(length);
      if (r.remaining || !total || total > MAX_FILE || offset + length > total)
        throw Error("Invalid Garmin protobuf fragment");
      const key = `${id}:${request}`;
      let fragment = this.fragments.get(key);
      if (!fragment) {
        if (offset !== 0 || this.fragments.size >= 4)
          throw Error("Unexpected protobuf offset");
        fragment = { total, offset: 0, bytes: new Uint8Array(total) };
        this.fragments.set(key, fragment);
      }
      if (fragment.offset !== offset || fragment.total !== total)
        throw Error("Missing or duplicate protobuf fragment");
      fragment.bytes.set(bytes, offset);
      fragment.offset += length;
      const complete = fragment.offset === total;
      if (offset === 0 && complete) await this.ack(id);
      else
        await this.link.send(
          ACK,
          new Writer().u16(id).u8(0).u16(request).u32(offset).u8(0).u8(0).data,
        );
      if (complete) {
        this.fragments.delete(key);
        if (id === PB_RESPONSE)
          this.protobufs.emit({ id: request, bytes: fragment.bytes });
        else await this.handleRequest(request, fragment.bytes);
      }
    } else if (id !== ACK && id !== DATA) {
      await this.ack(id, 2);
    }
    this.packets.emit(packet);
  }
  private async handleRequest(request: number, bytes: Uint8Array) {
    const root = proto(bytes);
    const file = bytesAt(root, 43);
    if (file && bytesAt(proto(file), 5)) {
      const reply = pBytes(43, pBytes(21, pNumber(1, 1)));
      await this.link.send(
        PB_RESPONSE,
        new Writer()
          .u16(request)
          .u32(0)
          .u32(reply.length)
          .u32(reply.length)
          .raw(reply).data,
      );
    }
    // Acknowledge informational Core connection-ready notifications; no phone data is provided.
  }
  private async ack(id: number, status = 0) {
    await this.link.send(ACK, new Writer().u16(id).u8(status).data);
  }
  private status(packet: Packet, expected: number) {
    const r = new Reader(packet.body);
    if (packet.id !== ACK || r.u16() !== expected)
      throw Error("Unexpected Garmin response");
    const status = r.u8();
    if (status !== 0)
      throw Error(`Band rejected command ${expected} (status ${status})`);
    return r;
  }
  private async exchange(id: number, body = new Uint8Array(0)) {
    const reply = this.packets.wait(
      (p) =>
        p.id === ACK && p.body.length >= 3 && new Reader(p.body).u16() === id,
    );
    try {
      await this.link.send(id, body);
      return await reply;
    } catch (error) {
      this.link.fail(error);
      throw error;
    }
  }
  private async sendProto(
    bytes: Uint8Array,
    request: number,
    type = PB_REQUEST,
  ) {
    const max = Math.max(1, this.maxPacket - 20);
    for (let offset = 0; offset < bytes.length; offset += max) {
      const part = bytes.slice(offset, offset + max);
      const reply = await this.exchange(
        type,
        new Writer()
          .u16(request)
          .u32(offset)
          .u32(bytes.length)
          .u32(part.length)
          .raw(part).data,
      );
      const r = this.status(reply, type);
      if (bytes.length > part.length) {
        if (
          r.u16() !== request ||
          r.u32() !== offset ||
          r.u8() !== 0 ||
          r.u8() !== 0
        )
          throw Error("Band rejected protobuf fragment");
      }
    }
  }
  private async requestProto(bytes: Uint8Array) {
    const request = (this.requestId = (this.requestId + 1) & 0xffff);
    const response = this.protobufs.wait((p) => p.id === request, 30000);
    try {
      await this.sendProto(bytes, request);
      const result = await response;
      return proto(result.bytes);
    } catch (error) {
      this.link.fail(error);
      throw error;
    }
  }
  async readAlarms(): Promise<AlarmSnapshot> {
    if (!this.connected) throw Error("Connect to the band first");
    // CIRQA uses FileAccess V2 by default. Include already-synced settings, never change archive flags.
    const candidates: { item: Uint8Array; size: number; modified: number }[] =
      [];
    const names = new Map<number, string>();
    let session: number | undefined;
    for (let page = 0; page < 100; page++) {
      const request = concat(
        session === undefined ? new Uint8Array(0) : pNumber(1, session),
        pNumber(3, 100),
        pNumber(7, 0),
      );
      const response = await this.requestProto(pBytes(43, pBytes(9, request)));
      const list = proto(requiredBytes(proto(requiredBytes(response, 43)), 10));
      if (numberAt(list, 1) !== 0)
        throw Error(
          `Band could not list settings (status ${numberAt(list, 1) ?? "missing"})`,
        );
      for (const f of list.filter((f) => f.number === 4 && f.wire === 2)) {
        const item = proto(f.bytes);
        const dataType = bytesAt(item, 2);
        if (!dataType) continue;
        const type = proto(dataType);
        const text = bytesAt(type, 2);
        const key = numberAt(type, 3);
        const name = text
          ? new TextDecoder().decode(text)
          : key === undefined
            ? ""
            : (names.get(key) ?? "");
        if (text && key !== undefined) names.set(key, name);
        if (
          (this.typeName && name === this.typeName) ||
          /^(settings|fit[_-]?type[_-]?2)$/i.test(name)
        ) {
          const size = numberAt(item, 3);
          if (size === undefined || size < 14 || size > MAX_FILE)
            throw Error("Band settings file has invalid size");
          if (!bytesAt(item, 1)) throw Error("Settings file has no identifier");
          candidates.push({
            item: f.bytes,
            size,
            modified: numberAt(item, 7) ?? 0,
          });
        }
      }
      session = numberAt(list, 2);
      if (session === undefined) break;
      // Same cursor is expected on subsequent pages; bounded page count prevents infinite listings.
      if (page === 99) throw Error("Band settings listing did not finish");
    }
    if (!candidates.length)
      throw Error(
        "The band did not expose a readable settings file. No alarms were changed.",
      );
    candidates.sort((a, b) => b.modified - a.modified);
    if (
      candidates.length > 1 &&
      candidates[0].modified === candidates[1].modified
    )
      throw Error(
        "Multiple current settings files were returned; refusing to guess",
      );
    const target = candidates[0];
    const response = await this.requestProto(
      pBytes(
        43,
        pBytes(
          1,
          concat(
            pBytes(1, target.item),
            pNumber(2, 24),
            pNumber(3, 0),
            pNumber(4, 0),
            pNumber(5, 15),
          ),
        ),
      ),
    );
    const pull = proto(requiredBytes(proto(requiredBytes(response, 43)), 2));
    if (numberAt(pull, 1) !== 0)
      throw Error(
        `Band rejected settings read (status ${numberAt(pull, 1) ?? "missing"})`,
      );
    const handle = numberAt(pull, 3);
    if (handle === undefined || handle > 65535)
      throw Error("Missing settings transfer handle");
    const bytes = await this.downloadPipe(handle);
    return readSettings(bytes);
  }
  private async downloadPipe(token: number) {
    const service = 0x2018;
    const parts: Uint8Array[] = [];
    let total = 0;
    let started = false;
    const closed = this.link.events.wait(
      (e) => e.kind === "management" && e.type === 3 && e.service === service,
      45000,
    );
    let handle = 0;
    try {
      handle = await this.link.openService(service);
      this.link.rawListeners.set(handle, (bytes) => {
        if (!started) {
          if (bytes.length !== 3 || bytes.some((x) => x !== 0))
            throw Error("Band rejected settings transfer");
          started = true;
          return;
        }
        total += bytes.length;
        if (total > MAX_FILE) throw Error("Compressed settings exceed limit");
        parts.push(bytes);
      });
      await this.link.sendRaw(
        handle,
        new Writer().u8(0).u8(0).u16(token).u16(0).data,
      );
      const close = await closed;
      if (
        close.kind !== "management" ||
        close.status !== 0 ||
        !started ||
        !total
      )
        throw Error("Settings transfer ended before receiving data");
      const compressed = concat(...parts);
      // Garmin's V2 pipe sends zlib; the native decoder verifies its checksum.
      if (typeof DecompressionStream === "undefined")
        throw Error("This browser cannot decompress Garmin settings");
      const reader = new Blob([compressed])
        .stream()
        .pipeThrough(new DecompressionStream("deflate"))
        .getReader();
      const output: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const next = await reader.read();
          if (next.done) break;
          size += next.value.length;
          if (size > MAX_FILE)
            throw Error("Decompressed settings exceed limit");
          output.push(next.value);
        }
      } finally {
        await reader.cancel();
      }
      return concat(...output);
    } catch (error) {
      this.link.fail(error);
      throw error;
    } finally {
      if (handle) this.link.rawListeners.delete(handle);
    }
  }
  async uploadSettings(bytes: Uint8Array) {
    if (bytes.length > MAX_FILE) throw Error("Settings file is too large");
    const nonce = crypto.getRandomValues(new Uint8Array(8));
    const create = new Writer()
      .u32(bytes.length)
      .u8(128)
      .u8(2)
      .u16(0)
      .u8(0)
      .u8(0)
      .u16(65535)
      .u16(0)
      .raw(nonce).data;
    const c = this.status(await this.exchange(CREATE, create), CREATE);
    if (c.u8() !== 0)
      throw Error("Band could not create an alarm settings file");
    const index = c.u16();
    if (c.u8() !== 128 || c.u8() !== 2)
      throw Error("Band reserved the wrong file type");
    c.u16();
    const u = this.status(
      await this.exchange(
        UPLOAD,
        new Writer().u16(index).u32(bytes.length).u32(0).u16(0).data,
      ),
      UPLOAD,
    );
    if (u.u8() !== 0 || u.u32() !== 0)
      throw Error("Band rejected settings upload");
    const max = u.u32();
    let crc = u.u16();
    if (max < bytes.length || crc !== 0)
      throw Error("Invalid upload size or CRC seed");
    for (let offset = 0; offset < bytes.length;) {
      const chunk = bytes.slice(offset, offset + this.maxPacket - 13);
      crc = crc16(chunk, crc);
      const data = new Writer().u8(0).u16(crc).u32(offset).raw(chunk).data;
      const status = this.status(await this.exchange(DATA, data), DATA);
      if (status.u8() !== 0 || status.u32() !== offset + chunk.length)
        throw Error("Band rejected an alarm settings chunk");
      offset += chunk.length;
    }
    const completed = await this.exchange(SYSTEM, Uint8Array.of(0, 0));
    this.status(completed, SYSTEM);
  }
}
