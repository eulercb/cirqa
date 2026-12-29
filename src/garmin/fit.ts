// SPDX-License-Identifier: AGPL-3.0-or-later
// Garmin settings schema adapted from Gadgetbridge fit_profile.json; see notices.
import { type Alarm, isAlarm } from "../alarms";
import { concat, crc16, Reader, Writer } from "./binary";
export type FitField = { number: number; type: number; bytes: Uint8Array };
export type FitRecord = { global: number; fields: FitField[] };
export type BandAlarm = Alarm & { slot: number; fields?: FitField[] };
export type AlarmSnapshot = {
  alarms: BandAlarm[];
  records: FitRecord[];
  fingerprint: string;
};
export const MAX_ALARMS = 10;
const EPOCH = 631065600;
const field = (number: number, type: number, bytes: Uint8Array): FitField => ({
  number,
  type,
  bytes,
});
const u8 = (n: number) => new Writer().u8(n).data;
const u16 = (n: number) => new Writer().u16(n).data;
const u32 = (n: number) => new Writer().u32(n).data;
export function repeatBits(days: number[]) {
  return days.length ? days.reduce((n, d) => n | (1 << d), 0) : 128;
}
export function repeatDays(bits: number) {
  if (!Number.isInteger(bits) || bits < 1 || bits > 128)
    throw Error("Unsupported alarm repeat pattern");
  return Array.from({ length: 7 }, (_, i) => i).filter((i) => bits & (1 << i));
}
export function decodeFit(bytes: Uint8Array): FitRecord[] {
  if (bytes.length < 14 || bytes.length > 1024 * 1024)
    throw Error("Invalid settings file size");
  const header = bytes[0];
  if (
    ![12, 14].includes(header) ||
    new TextDecoder().decode(bytes.slice(8, 12)) !== ".FIT"
  )
    throw Error("Not a FIT file");
  const size = new Reader(bytes.slice(4, 8)).u32();
  if (
    size + header + 2 !== bytes.length ||
    crc16(bytes) !== 0 ||
    (header === 14 && crc16(bytes.slice(0, 14)) !== 0)
  )
    throw Error("FIT integrity check failed");
  const definitions = new Map<
    number,
    {
      global: number;
      fields: { number: number; size: number; type: number }[];
      devSize: number;
      little: boolean;
    }
  >();
  const r = new Reader(bytes.slice(header, header + size));
  const records: FitRecord[] = [];
  while (r.remaining) {
    const tag = r.u8();
    if (tag & 128)
      throw Error("Compressed timestamp records are unsupported in settings");
    const local = tag & 15;
    if (tag & 64) {
      r.u8();
      const arch = r.u8();
      if (arch > 1) throw Error("Invalid FIT architecture");
      const global = new Reader(r.take(2), arch === 0).u16();
      const count = r.u8();
      const fields = Array.from({ length: count }, () => ({
        number: r.u8(),
        size: r.u8(),
        type: r.u8(),
      }));
      let devSize = 0;
      if (tag & 32) {
        const n = r.u8();
        for (let i = 0; i < n; i++) {
          r.u8();
          devSize += r.u8();
          r.u8();
        }
      }
      definitions.set(local, { global, fields, devSize, little: arch === 0 });
    } else {
      const def = definitions.get(local);
      if (!def) throw Error("Missing FIT record definition");
      if (!def.little && [0, 2, 222].includes(def.global))
        throw Error("Big-endian alarm settings are unsupported");
      const fields = def.fields.map((f) =>
        field(f.number, f.type, r.take(f.size)),
      );
      r.take(def.devSize);
      if (def.devSize && def.global === 222)
        throw Error("Developer alarm fields cannot be preserved");
      records.push({ global: def.global, fields });
      if (records.length > 10000) throw Error("Too many FIT records");
    }
  }
  return records;
}
export function encodeFit(records: FitRecord[]): Uint8Array {
  const parts: Uint8Array[] = [];
  for (const record of records) {
    if (
      record.fields.length > 255 ||
      record.fields.some((f) => f.bytes.length > 255 || !f.bytes.length)
    )
      throw Error("FIT field too large or empty");
    const def = new Writer()
      .u8(64)
      .u8(0)
      .u8(0)
      .u16(record.global)
      .u8(record.fields.length);
    for (const f of record.fields)
      def.u8(f.number).u8(f.bytes.length).u8(f.type);
    parts.push(def.data, u8(0), ...record.fields.map((f) => f.bytes));
  }
  const data = concat(...parts);
  const header = new Writer()
    .u8(14)
    .u8(0x20)
    .u16(2160)
    .u32(data.length)
    .raw(new TextEncoder().encode(".FIT")).data;
  const file = concat(header, u16(crc16(header)), data);
  return concat(file, u16(crc16(file)));
}
function numeric(record: FitRecord, n: number, fallback?: number) {
  const f = record.fields.find((f) => f.number === n);
  if (!f) {
    if (fallback !== undefined) return fallback;
    throw Error(`Missing alarm field ${n}`);
  }
  const r = new Reader(f.bytes);
  if (f.bytes.length === 1) return r.u8();
  if (f.bytes.length === 2) return r.u16();
  if (f.bytes.length === 4) return r.u32();
  throw Error("Invalid numeric alarm field");
}
export function fingerprint(alarms: BandAlarm[]) {
  return JSON.stringify(
    alarms
      .map((a) => ({
        slot: a.slot,
        time: a.time,
        days: a.days,
        enabled: a.enabled,
        fields: a.fields?.map((f) => [f.number, f.type, Array.from(f.bytes)]),
      }))
      .sort((a, b) => a.slot - b.slot),
  );
}
export function readSettings(bytes: Uint8Array): AlarmSnapshot {
  const records = decodeFit(bytes);
  const id = records.find((r) => r.global === 0);
  if (!id || numeric(id, 0) !== 2)
    throw Error("The band did not return a FIT settings file");
  const alarmRecords = records.filter((r) => r.global === 222);
  const alarms: BandAlarm[] = alarmRecords.map((record, i) => {
    const slot = numeric(record, 254, i);
    const minutes = numeric(record, 0);
    const enabled = numeric(record, 2);
    if (slot >= MAX_ALARMS || minutes >= 1440 || ![0, 1].includes(enabled))
      throw Error("Unsupported alarm settings received");
    return {
      id: `band-${slot}`,
      slot,
      label: `Band alarm ${slot + 1}`,
      time: `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`,
      days: repeatDays(numeric(record, 1)),
      enabled: enabled === 1,
      fields: record.fields,
    };
  });
  // Older firmware may report alarms only as device-settings arrays.
  if (!alarmRecords.length) {
    const settings = records.find(
      (r) => r.global === 2 && r.fields.some((f) => f.number === 8),
    );
    if (settings) {
      const values = (n: number, width: number) => {
        const f = settings.fields.find((f) => f.number === n);
        if (!f || f.bytes.length % width)
          throw Error("Incomplete alarm settings arrays");
        const r = new Reader(f.bytes);
        return Array.from({ length: f.bytes.length / width }, () =>
          width === 4 ? r.u32() : width === 2 ? r.u16() : r.u8(),
        );
      };
      const times = values(8, 2),
        enabled = values(28, 1),
        repeats = values(92, 4);
      if (
        times.length !== enabled.length ||
        times.length !== repeats.length ||
        times.length > MAX_ALARMS
      )
        throw Error("Inconsistent alarm arrays");
      times.forEach((minutes, slot) => {
        if (minutes >= 1440 || ![0, 1].includes(enabled[slot]))
          throw Error("Invalid alarm array");
        alarms.push({
          id: `band-${slot}`,
          slot,
          label: `Band alarm ${slot + 1}`,
          time: `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`,
          days: repeatDays(repeats[slot]),
          enabled: !!enabled[slot],
        });
      });
    }
  }
  if (new Set(alarms.map((a) => a.slot)).size !== alarms.length)
    throw Error("Duplicate alarm slots");
  alarms.sort((a, b) => a.slot - b.slot);
  return { alarms, records, fingerprint: fingerprint(alarms) };
}
export function writeSettings(
  alarms: BandAlarm[],
  now = new Date(),
): Uint8Array {
  if (
    alarms.length > MAX_ALARMS ||
    alarms.some((a) => !isAlarm(a)) ||
    new Set(alarms.map((a) => a.slot)).size !== alarms.length ||
    alarms.some(
      (a) => !Number.isInteger(a.slot) || a.slot < 0 || a.slot >= MAX_ALARMS,
    )
  )
    throw Error("Invalid band alarm list");
  const created = Math.floor(now.getTime() / 1000) - EPOCH;
  const records: FitRecord[] = [
    {
      global: 0,
      fields: [
        field(0, 0, u8(2)),
        field(1, 0x84, u16(1)),
        field(2, 0x84, u16(65534)),
        field(3, 0x8c, u32(1)),
        field(4, 0x86, u32(created)),
        field(5, 0x84, u16(1)),
      ],
    },
  ];
  const ordered = [...alarms].sort((a, b) => a.slot - b.slot);
  ordered.forEach((alarm, index) => {
    const [h, m] = alarm.time.split(":").map(Number);
    const fields = new Map<number, FitField>(
      (alarm.fields ?? []).map((f) => [
        f.number,
        { ...f, bytes: f.bytes.slice() },
      ]),
    );
    const set = (n: number, t: number, b: Uint8Array) =>
      fields.set(n, field(n, t, b));
    set(0, 0x84, u16(h * 60 + m));
    set(1, 0x8c, u32(repeatBits(alarm.days)));
    set(2, 0, u8(alarm.enabled ? 1 : 0));
    set(254, 0x84, u16(index));
    if (!fields.has(3)) set(3, 0, u8(2));
    if (!fields.has(4)) set(4, 0, u8(0));
    set(5, 0x86, u32(created)); // Match Gadgetbridge: stamp the outgoing settings update.
    if (!fields.has(7)) set(7, 2, u8(0));
    if (!fields.has(8)) set(8, 0, u8(0));
    records.push({
      global: 222,
      fields: [...fields.values()].sort((a, b) => a.number - b.number),
    });
  });
  if (ordered.length)
    records.push({
      global: 2,
      fields: [
        field(
          8,
          0x84,
          concat(
            ...ordered.map((a) => {
              const [h, m] = a.time.split(":").map(Number);
              return u16(h * 60 + m);
            }),
          ),
        ),
        field(9, 0, Uint8Array.from(ordered.map(() => 5))),
        field(28, 0, Uint8Array.from(ordered.map((a) => (a.enabled ? 1 : 0)))),
        field(92, 0x8c, concat(...ordered.map((a) => u32(repeatBits(a.days))))),
      ],
    });
  return encodeFit(records);
}
export function sameAlarms(a: BandAlarm[], b: BandAlarm[]) {
  const describe = (alarms: BandAlarm[]) =>
    JSON.stringify(
      [...alarms]
        .sort((a, b) => a.slot - b.slot)
        .map((x) => [x.time, x.days, x.enabled]),
    );
  return describe(a) === describe(b);
}
