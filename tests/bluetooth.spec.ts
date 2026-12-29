import { test, expect } from "@playwright/test";
import { buildSync } from "esbuild";
import {
  crc16,
  CobsStream,
  cobsEncode,
  frame,
  parseFrame,
} from "../src/garmin/binary";
import {
  decodeFit,
  encodeFit,
  readSettings,
  repeatBits,
  repeatDays,
  sameAlarms,
  writeSettings,
} from "../src/garmin/fit";
import { AlarmSync } from "../src/garmin/sync";
import { GarminClient } from "../src/garmin/client";
import { SimulatedBand, initialAlarms } from "./fixtures/band";
const inject = buildSync({
  entryPoints: ["tests/fixtures/browser-band.ts"],
  bundle: true,
  write: false,
  format: "iife",
  target: "es2022",
}).outputFiles[0].text;
async function session() {
  const band = new SimulatedBand();
  const client = new GarminClient();
  await client.connect(band);
  const sync = new AlarmSync(client);
  await sync.read();
  return { band, client, sync };
}
test("Garmin framing uses reference CRC and handles concatenated fragmented frames", () => {
  expect(crc16(new TextEncoder().encode("123456789"))).toBe(0xbb3d);
  const a = frame(5000, Uint8Array.of(0x8d, 0x13, 0));
  const b = frame(5031);
  expect(Array.from(b)).toEqual([6, 0, 167, 19, 59, 117]);
  const stream = new CobsStream();
  const encoded = cobsEncode(a);
  expect(stream.push(encoded.slice(0, 3))).toEqual([]);
  const result = stream.push(
    new Uint8Array([...encoded.slice(3), ...cobsEncode(b)]),
  );
  expect(result.map(parseFrame).map((p) => p.id)).toEqual([5000, 5031]);
  expect(() => parseFrame(Uint8Array.of(6, 0, 167, 19, 0, 0))).toThrow(
    "checksum",
  );
});
test("FIT settings encode minutes, weekday bits and once-only and preserve extra alarm fields", () => {
  expect(repeatBits([0, 4, 6])).toBe(81);
  expect(repeatBits([])).toBe(128);
  expect(repeatDays(31)).toEqual([0, 1, 2, 3, 4]);
  expect(() => repeatDays(129)).toThrow();
  const initial = readSettings(
    writeSettings(initialAlarms, new Date("2026-01-01T00:00:00Z")),
  );
  initial.alarms[0].fields!.push({
    number: 20,
    type: 0,
    bytes: Uint8Array.of(4),
  });
  const updated = readSettings(
    writeSettings([
      { ...initial.alarms[0], time: "23:59", days: [], enabled: false },
    ]),
  );
  expect(updated.alarms[0]).toMatchObject({
    time: "23:59",
    days: [],
    enabled: false,
  });
  expect(updated.alarms[0].fields!.find((f) => f.number === 20)?.bytes).toEqual(
    Uint8Array.of(4),
  );
  const record = updated.records.find((r) => r.global === 222)!;
  expect(Array.from(record.fields.find((f) => f.number === 0)!.bytes)).toEqual([
    159, 5,
  ]);
  const invalid = writeSettings(initialAlarms);
  invalid[invalid.length - 1] ^= 1;
  expect(() => decodeFit(invalid)).toThrow("integrity");
  expect(readSettings(writeSettings([])).alarms).toEqual([]);
});
test("real GATT/ML/GFDI flow reads, creates, edits, toggles and deletes through verified read-back", async () => {
  const { band, client, sync } = await session();
  try {
    expect(client.version).toBe("5.20");
    expect(sync.snapshot!.alarms).toHaveLength(1);
    await sync.change((list) => [
      ...list,
      {
        id: "new",
        slot: 1,
        label: "Local label",
        time: "18:45",
        days: [5, 6],
        enabled: true,
      },
    ]);
    expect(readSettings(band.bytes).alarms[1]).toMatchObject({
      time: "18:45",
      days: [5, 6],
    });
    await sync.change((list) =>
      list.map((a) =>
        a.slot === 1 ? { ...a, time: "19:15", enabled: false } : a,
      ),
    );
    expect(sync.snapshot!.alarms[1]).toMatchObject({
      time: "19:15",
      enabled: false,
    });
    await sync.change((list) => list.filter((a) => a.slot !== 0));
    expect(sync.snapshot!.alarms).toHaveLength(1);
    await sync.change(() => []);
    expect(sync.snapshot!.alarms).toHaveLength(0);
    expect(band.writes).toBe(4);
    expect(band.reads).toBe(9);
    expect(band.maxAtt).toBeLessThanOrEqual(20);
  } finally {
    client.disconnect();
  }
});
test("stale band state is refreshed without uploading", async () => {
  const { band, client, sync } = await session();
  try {
    band.bytes = writeSettings([{ ...initialAlarms[0], time: "09:30" }]);
    await expect(sync.change(() => [])).rejects.toThrow("changed since");
    expect(band.writes).toBe(0);
    expect(sync.snapshot!.alarms[0].time).toBe("09:30");
  } finally {
    client.disconnect();
  }
});
for (const mode of [
  "rejectCreate",
  "rejectFinal",
  "disconnectOnData",
] as const) {
  test(`${mode} never reports successful sync`, async () => {
    const { band, client, sync } = await session();
    try {
      band[mode] = true;
      await expect(sync.change(() => [])).rejects.toThrow();
      expect(sync.snapshot).toBeNull();
    } finally {
      client.disconnect();
    }
  });
}
test("acknowledged but unapplied upload reports actual band state", async () => {
  const { band, client, sync } = await session();
  try {
    band.ignoreUpload = true;
    await expect(sync.change(() => [])).rejects.toThrow("different alarms");
    expect(sync.snapshot!.alarms).toHaveLength(1);
  } finally {
    client.disconnect();
  }
});
test("corrupt read invalidates the snapshot and blocks writes", async () => {
  const { band, client, sync } = await session();
  try {
    band.corruptRead = true;
    await expect(sync.read()).rejects.toThrow("integrity");
    expect(sync.snapshot).toBeNull();
    await expect(sync.change(() => [])).rejects.toThrow("Read band alarms");
    expect(band.writes).toBe(0);
  } finally {
    client.disconnect();
  }
});
test("browser UI creates, edits and deletes band alarms separately from local plans", async ({
  page,
}) => {
  await page.addInitScript(inject);
  await page.goto("/");
  await page.getByRole("button", { name: "Connect band", exact: true }).click();
  await expect(page.locator("#band-alarm-list .alarm-card")).toHaveCount(1);
  await page
    .getByRole("button", { name: "Add band alarm", exact: false })
    .click();
  await page.getByLabel("Band alarm time", { exact: true }).fill("18:45");
  await page.getByRole("button", { name: "Save to band", exact: true }).click();
  await expect(page.locator("#band-alarm-list .alarm-card")).toHaveCount(2);
  await expect(page.locator("#band-message")).toContainText(
    "Changes confirmed",
  );
  await page
    .getByRole("button", { name: "Edit band alarm 2", exact: true })
    .click();
  await page.getByLabel("Band alarm time", { exact: true }).fill("19:15");
  await page.getByRole("button", { name: "Save to band", exact: true }).click();
  await expect(page.locator("#band-alarm-list")).toContainText("19:15");
  await page
    .getByRole("button", { name: "Delete band alarm 2", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Delete from band", exact: true })
    .click();
  await expect(page.locator("#band-alarm-list .alarm-card")).toHaveCount(1);
  await expect(page.locator("#alarm-list .alarm-card")).toHaveCount(0);
  await page.getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(page.locator("#band-alarm-list .alarm-card")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Add band alarm", exact: false }),
  ).toBeDisabled();
});
test("browser UI exposes rejected writes and never shows verified success", async ({
  page,
}) => {
  await page.addInitScript(inject);
  await page.goto("/");
  await page.getByRole("button", { name: "Connect band", exact: true }).click();
  await expect(page.locator("#band-alarm-list .alarm-card")).toHaveCount(1);
  await page.evaluate(() => {
    (window as any).testBand.rejectCreate = true;
  });
  await page
    .getByRole("button", { name: "Edit band alarm 1", exact: true })
    .click();
  await page.getByLabel("Band alarm time", { exact: true }).fill("08:00");
  await page.getByRole("button", { name: "Save to band", exact: true }).click();
  await expect(page.locator("#band-editor-error")).toContainText(
    "could not create",
  );
  await expect(page.locator("#band-message")).not.toContainText(
    "Changes confirmed",
  );
});

test("Garmin official FIT SDK independently validates the generated settings file", async () => {
  const { Decoder, Stream } = await import("@garmin/fitsdk");
  const bytes = writeSettings(initialAlarms, new Date("2026-01-01T00:00:00Z"));
  const decoder = new Decoder(Stream.fromByteArray(Array.from(bytes)));
  expect(decoder.isFIT()).toBe(true);
  expect(decoder.checkIntegrity()).toBe(true);
  const decoded = decoder.read({ includeUnknownData: true });
  expect(decoded.errors).toEqual([]);
  expect(decoded.messages.fileIdMesgs[0].type).toBe("settings");
  expect(decoded.messages.fileIdMesgs[0].manufacturer).toBe("garmin");
});

test("a failure during the pre-write read invalidates stale state and performs no upload", async () => {
  const { band, client, sync } = await session();
  try {
    band.corruptRead = true;
    await expect(sync.change(() => [])).rejects.toThrow("integrity");
    expect(sync.snapshot).toBeNull();
    expect(band.writes).toBe(0);
  } finally {
    client.disconnect();
  }
});

test("unsupported reliable Garmin channels fail without a settings write", async () => {
  const band = new SimulatedBand();
  band.reliable = true;
  const client = new GarminClient();
  await expect(client.connect(band)).rejects.toThrow("reliable ML");
  expect(client.connected).toBe(false);
  expect(band.writes).toBe(0);
});

test("concurrent alarm operations are rejected while one is in progress", async () => {
  const { client, sync } = await session();
  try {
    const read = sync.read();
    await expect(sync.change(() => [])).rejects.toThrow("in progress");
    await read;
  } finally {
    client.disconnect();
  }
});

test("cancelling the browser chooser leaves the UI usable without claiming a connection", async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "bluetooth", {
      value: {
        requestDevice: async () => {
          throw new DOMException("Cancelled", "NotFoundError");
        },
      },
    }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Connect band", exact: true }).click();
  await expect(page.locator("#band-error")).toContainText(
    "No band was selected",
  );
  await expect(
    page.getByRole("button", { name: "Connect band", exact: true }),
  ).toBeEnabled();
  await expect(page.locator("#add-band")).toBeDisabled();
});

test("a browser-permitted device connects directly without invoking the chooser", async () => {
  const band = new SimulatedBand();
  band.requestDevice = async () => {
    throw Error("Chooser must not be opened");
  };
  const client = new GarminClient();
  try {
    await client.connect(band, band.device);
    expect(client.connected).toBe(true);
    expect((await client.readAlarms()).alarms).toHaveLength(1);
    expect(band.writes).toBe(0);
  } finally {
    client.disconnect();
  }
});

const rememberedInject =
  inject +
  `
window.chooserCalls = 0;
navigator.bluetooth.getDevices = async () => [window.testBand.device];
navigator.bluetooth.requestDevice = async () => { window.chooserCalls++; throw new Error('Chooser must not be opened for an allowed band'); };
`;

test("previously allowed bands reconnect after reload without scanning or automatic connection", async ({
  page,
}) => {
  await page.addInitScript(rememberedInject);
  await page.goto("/");
  await expect(
    page.getByRole("button", {
      name: "Reconnect CIRQA Smart Band",
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.locator("#band-badge")).toHaveText("Disconnected");
  await page
    .getByRole("button", { name: "Reconnect CIRQA Smart Band", exact: true })
    .click();
  await expect(page.locator("#band-alarm-list .alarm-card")).toHaveCount(1);
  expect(await page.evaluate(() => (window as any).chooserCalls)).toBe(0);
  await expect(page.getByRole("button", { name: "Find and allow band", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Disconnect", exact: true }).click();
  await page
    .getByRole("button", { name: "Reconnect band", exact: true })
    .click();
  await expect(page.locator("#band-alarm-list .alarm-card")).toHaveCount(1);
  await page.reload();
  await expect(page.locator("#band-badge")).toHaveText("Disconnected");
  await page
    .getByRole("button", { name: "Reconnect band", exact: true })
    .click();
  await expect(page.locator("#band-alarm-list .alarm-card")).toHaveCount(1);
  expect(await page.evaluate(() => (window as any).chooserCalls)).toBe(0);
});

test("Android pairing alone is explained, and first browser access uses the explicit chooser", async ({
  page,
}) => {
  await page.addInitScript(
    inject +
      `
    window.chooserCalls = 0;
    navigator.bluetooth.getDevices = async () => [];
    const choose = navigator.bluetooth.requestDevice;
    navigator.bluetooth.requestDevice = async options => { window.chooserCalls++; return choose(options); };
  `,
  );
  await page.goto("/");
  await expect(page.locator("#saved-bands-message")).toContainText(
    "Android’s paired-device list is separate",
  );
  expect(await page.evaluate(() => (window as any).chooserCalls)).toBe(0);
  await expect(page.locator("#saved-band-list button")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Find and allow band", exact: true })
    .click();
  await expect(page.locator("#band-alarm-list .alarm-card")).toHaveCount(1);
  expect(await page.evaluate(() => (window as any).chooserCalls)).toBe(1);
});

test("failure to enumerate permissions still allows an explicit first-time chooser", async ({
  page,
}) => {
  await page.addInitScript(
    inject +
      `navigator.bluetooth.getDevices = async () => { throw new Error('Permission enumeration unavailable'); };`,
  );
  await page.goto("/");
  await expect(page.locator("#saved-bands-message")).toContainText(
    "Could not check browser device permissions",
  );
  await page
    .getByRole("button", { name: "Find and allow band", exact: true })
    .click();
  await expect(page.locator("#band-alarm-list .alarm-card")).toHaveCount(1);
});

test("an unreachable remembered band reports a connection error without opening a chooser", async ({
  page,
}) => {
  await page.addInitScript(
    rememberedInject +
      `window.testBand.device.gatt.connect = async () => { throw new DOMException('Unavailable', 'NetworkError'); };`,
  );
  await page.goto("/");
  await page
    .getByRole("button", { name: "Reconnect CIRQA Smart Band", exact: true })
    .click();
  await expect(page.locator("#band-error")).toContainText(
    "The band is not reachable",
  );
  await expect(page.locator("#band-badge")).toHaveText("Disconnected");
  await expect(page.locator("#add-band")).toBeDisabled();
  expect(await page.evaluate(() => (window as any).chooserCalls)).toBe(0);
});
