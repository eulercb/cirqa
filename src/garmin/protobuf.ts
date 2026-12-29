// SPDX-License-Identifier: AGPL-3.0-or-later
// Minimal, bounded protobuf wire support for Garmin FileAccess (Gadgetbridge schemas).
import { concat, Reader } from "./binary";
export type Proto = {
  number: number;
  wire: number;
  bytes: Uint8Array;
  value?: number;
}[];
function varint(value: number) {
  if (!Number.isSafeInteger(value) || value < 0)
    throw Error("Invalid protobuf integer");
  const bytes: number[] = [];
  do {
    const byte = value % 128;
    value = Math.floor(value / 128);
    bytes.push(byte | (value ? 128 : 0));
  } while (value);
  return Uint8Array.from(bytes);
}
export const pNumber = (field: number, value: number) =>
  concat(varint(field * 8), varint(value));
export const pBytes = (field: number, value: Uint8Array) =>
  concat(varint(field * 8 + 2), varint(value.length), value);
export const pText = (field: number, value: string) =>
  pBytes(field, new TextEncoder().encode(value));
export function proto(bytes: Uint8Array): Proto {
  const r = new Reader(bytes);
  const fields: Proto = [];
  const readVar = () => {
    let n = 0,
      factor = 1;
    for (let i = 0; i < 10; i++) {
      const b = r.u8();
      n += (b & 127) * factor;
      if (!Number.isSafeInteger(n)) throw Error("Protobuf integer too large");
      if (!(b & 128)) return n;
      factor *= 128;
    }
    throw Error("Invalid protobuf varint");
  };
  while (r.remaining) {
    const key = readVar(),
      number = Math.floor(key / 8),
      wire = key & 7;
    if (!number) throw Error("Invalid protobuf field");
    const start = r.position;
    let value: number | undefined;
    if (wire === 0) value = readVar();
    else if (wire === 2) r.take(readVar());
    else if (wire === 1) r.take(8);
    else if (wire === 5) r.take(4);
    else throw Error("Unsupported protobuf wire type");
    const raw = bytes.slice(start, r.position);
    let data = raw;
    if (wire === 2) {
      const q = new Reader(raw);
      let len = 0,
        f = 1;
      for (;;) {
        const b = q.u8();
        len += (b & 127) * f;
        if (!(b & 128)) break;
        f *= 128;
      }
      data = q.take(len);
    }
    fields.push({ number, wire, bytes: data, value });
    if (fields.length > 10000) throw Error("Too many protobuf fields");
  }
  return fields;
}
export const numberAt = (p: Proto, n: number) =>
  p.find((f) => f.number === n && f.wire === 0)?.value;
export const bytesAt = (p: Proto, n: number) =>
  p.find((f) => f.number === n && f.wire === 2)?.bytes;
export function requiredBytes(p: Proto, n: number) {
  const bytes = bytesAt(p, n);
  if (!bytes) throw Error(`Missing protobuf field ${n}`);
  return bytes;
}
