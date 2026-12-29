// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AlarmSnapshot,
  type BandAlarm,
  MAX_ALARMS,
  sameAlarms,
  writeSettings,
} from "./fit";
export interface AlarmPort {
  connected: boolean;
  readAlarms(): Promise<AlarmSnapshot>;
  uploadSettings(bytes: Uint8Array): Promise<void>;
}
export class AlarmSync {
  snapshot: AlarmSnapshot | null = null;
  busy = false;
  lastRead: Date | null = null;
  constructor(
    readonly device: AlarmPort,
    readonly changed: () => void = () => {},
  ) {}
  invalidate() {
    this.snapshot = null;
    this.lastRead = null;
    this.changed();
  }
  private async operation<T>(action: () => Promise<T>): Promise<T> {
    if (this.busy) throw Error("Another band operation is in progress");
    if (!this.device.connected) throw Error("Connect to your band first");
    this.busy = true;
    this.changed();
    try {
      return await action();
    } finally {
      this.busy = false;
      this.changed();
    }
  }
  async read() {
    return this.operation(async () => {
      try {
        this.snapshot = await this.device.readAlarms();
        this.lastRead = new Date();
        return this.snapshot;
      } catch (error) {
        this.invalidate();
        throw error;
      }
    });
  }
  async change(edit: (alarms: BandAlarm[]) => BandAlarm[]) {
    return this.operation(async () => {
      const baseline = this.snapshot;
      if (!baseline) throw Error("Read band alarms before making changes");
      try {
        this.snapshot = null;
        this.lastRead = null;
        this.changed();
        const latest = await this.device.readAlarms();
        if (latest.fingerprint !== baseline.fingerprint) {
          this.snapshot = latest;
          this.lastRead = new Date();
          throw Error(
            "Band alarms changed since your last read. Review the refreshed list and try again.",
          );
        }
        this.snapshot = latest;
        this.lastRead = new Date();
        const desired = edit(
          latest.alarms.map((a) => ({
            ...a,
            days: [...a.days],
            fields: a.fields?.map((f) => ({ ...f, bytes: f.bytes.slice() })),
          })),
        );
        if (desired.length > MAX_ALARMS)
          throw Error(`The band supports at most ${MAX_ALARMS} alarms`);
        const payload = writeSettings(desired);
        this.snapshot = null;
        this.changed();
        await this.device.uploadSettings(payload);
        const confirmed = await this.device.readAlarms();
        this.snapshot = confirmed;
        this.lastRead = new Date();
        if (!sameAlarms(desired, confirmed.alarms))
          throw Error(
            "The transfer was acknowledged, but the band returned different alarms. The displayed list is the actual read-back state.",
          );
        return confirmed;
      } catch (error) {
        if (!this.snapshot) this.lastRead = null;
        throw error;
      }
    });
  }
}
