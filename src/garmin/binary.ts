// SPDX-License-Identifier: AGPL-3.0-or-later
// Garmin framing reference: Gadgetbridge, see THIRD_PARTY_NOTICES.md.
export const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
};
export class Writer {
  private bytes: number[] = [];
  u8(n: number) {
    this.bytes.push(n & 255);
    return this;
  }
  u16(n: number) {
    return this.u8(n).u8(n >>> 8);
  }
  u32(n: number) {
    return this.u16(n).u16(n >>> 16);
  }
  raw(bytes: Uint8Array) {
    this.bytes.push(...bytes);
    return this;
  }
  string(s: string) {
    const bytes = new TextEncoder().encode(s);
    if (bytes.length > 255) throw Error("String too long");
    return this.u8(bytes.length).raw(bytes);
  }
  get data() {
    return Uint8Array.from(this.bytes);
  }
}
export class Reader {
  position = 0;
  constructor(
    readonly bytes: Uint8Array,
    readonly little = true,
  ) {}
  get remaining() {
    return this.bytes.length - this.position;
  }
  take(size: number) {
    if (!Number.isInteger(size) || size < 0 || size > this.remaining)
      throw Error("Truncated Garmin data");
    const result = this.bytes.slice(this.position, this.position + size);
    this.position += size;
    return result;
  }
  u8() {
    return this.take(1)[0];
  }
  u16() {
    const b = this.take(2);
    return this.little ? b[0] | (b[1] << 8) : b[1] | (b[0] << 8);
  }
  u32() {
    const b = this.take(4);
    return new DataView(b.buffer).getUint32(0, this.little);
  }
  string() {
    return new TextDecoder().decode(this.take(this.u8()));
  }
}
export function crc16(bytes: Uint8Array, seed = 0) {
  let crc = seed;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++)
      crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
  }
  return crc;
}
export type Packet = { id: number; body: Uint8Array };
export function frame(id: number, body = new Uint8Array(0)): Uint8Array {
  const data = new Writer()
    .u16(body.length + 6)
    .u16(id)
    .raw(body).data;
  return new Writer().raw(data).u16(crc16(data)).data;
}
export function parseFrame(bytes: Uint8Array): Packet {
  const r = new Reader(bytes);
  const size = r.u16();
  const code = r.u16();
  if (size < 6 || size !== bytes.length || crc16(bytes) !== 0)
    throw Error("Invalid Garmin packet length or checksum");
  return {
    id: code & 0x8000 ? (code & 255) + 5000 : code,
    body: r.take(size - 6),
  };
}
export function cobsEncode(bytes: Uint8Array) {
  const out = [0, 0];
  let codeAt = 1;
  let code = 1;
  for (const byte of bytes) {
    if (byte === 0) {
      out[codeAt] = code;
      codeAt = out.length;
      out.push(0);
      code = 1;
    } else {
      out.push(byte);
      code++;
      if (code === 255) {
        out[codeAt] = code;
        codeAt = out.length;
        out.push(0);
        code = 1;
      }
    }
  }
  out[codeAt] = code;
  out.push(0);
  return Uint8Array.from(out);
}
export function cobsDecode(bytes: Uint8Array) {
  const out: number[] = [];
  let i = 0;
  while (i < bytes.length) {
    const code = bytes[i++];
    if (!code || i + code - 1 > bytes.length) throw Error("Invalid COBS frame");
    for (let j = 1; j < code; j++) out.push(bytes[i++]);
    if (code < 255 && i < bytes.length) out.push(0);
  }
  return Uint8Array.from(out);
}
export class CobsStream {
  private bytes: number[] = [];
  private started = false;
  reset() {
    this.bytes = [];
    this.started = false;
  }
  push(bytes: Uint8Array): Uint8Array[] {
    const frames: Uint8Array[] = [];
    for (const byte of bytes) {
      if (byte === 0) {
        if (this.started && this.bytes.length) {
          frames.push(cobsDecode(Uint8Array.from(this.bytes)));
        }
        this.bytes = [];
        this.started = true;
      } else if (this.started) {
        this.bytes.push(byte);
        if (this.bytes.length > 65536) {
          this.reset();
          throw Error("Garmin frame exceeds limit");
        }
      }
    }
    return frames;
  }
}
