# Garmin CIRQA integration research

## Target

User-confirmed device: **Garmin CIRQA Smart Band**, software **5.20**. The user reports that Gadgetbridge can read and write its alarms. This is not yet verified with hardware by this project.

## Source inspected

Gadgetbridge's [GitHub repository](https://github.com/Freeyourgadget/Gadgetbridge) is archived; its metadata reports the last push on 2024-12-23 and directs development to [Codeberg](https://codeberg.org/Freeyourgadget/Gadgetbridge). The inspected GitHub master tree was `a0948ee1cbc2a870f91d313f8e37df5f524465f7`.

The archived tree has Garmin device coordinators but no CIRQA entry. It must not be treated as the current implementation used on the user's band.

Relevant paths, relative to `app/src/main/java/nodomain/freeyourgadget/gadgetbridge/service/devices/garmin/`:

- `GarminSupport.java`: selects Garmin communicator V2, with V1 fallback, and initializes the connection. No `onSetAlarms` implementation appears in this version of the file.
- `communicator/v1/CommunicatorV1.java`: Garmin GFDI BLE service discovery, receive notifications and fragmented writes.
- `communicator/v2/CommunicatorV2.java`: Garmin multiplexed BLE service and channel negotiation. Discovering a GATT service alone does not establish a working GFDI session.
- `fit/messages/FitAlarmSettings.java`: FIT global message 222 with a time accessor.
- `fit/fieldDefinitions/FieldDefinitionAlarm.java`: alarm time represented as minutes since midnight. This scalar encoding alone does not define an alarm-list read/write protocol, repetition flags, slots or deletion behavior.

These observations identify where to research; they do not establish CIRQA firmware 5.20 compatibility. No Gadgetbridge implementation code has been copied into the app.

## Current upstream findings

Codeberg became reachable on the next investigation. The current tree root reported by its API is `23316add1db9e3275a9a25bf1161e9b771d9227f`. The full recursive tree response was truncated, so CIRQA discovery was verified separately using the complete Garmin watches subtree and direct source requests.

- [`GarminCirqaCoordinator.java`](https://codeberg.org/Freeyourgadget/Gadgetbridge/src/commit/23316add1db9e3275a9a25bf1161e9b771d9227f/app/src/main/java/nodomain/freeyourgadget/gadgetbridge/devices/garmin/watches/cirqa/GarminCirqaCoordinator.java) matches the advertised name `CIRQA Smart Band`. It marks support experimental and selects the new sync protocol by default. It disables sound, backlight and alarm title presets because the device has no speaker or screen. Local labels in our app must remain local metadata.
- The current `GarminSupport.onSetAlarms` creates a FIT settings file containing a file ID, alarm records, and device settings arrays, then submits it through `FileTransferHandler.initiateUpload`. This is a file-transfer operation over a Garmin session, not a single characteristic write.
- Alarm records include time, repetition, enabled state, sound, backlight, creation time, snooze, label and message index. Zero repetition is represented as 128 for once-only alarms. The weekday bit mapping still needs tracing from the common Alarm model before implementation.
- The inherited watch coordinator offers 10 slots unless the device reports the realtime-settings capability, in which case this alarm path is disabled. This is not yet a hardware-confirmed CIRQA limit.
- Successful transfer and actual resulting device alarm state must be distinguished. Deletion and empty-list semantics still need validation. No firmware 5.20 hardware checks have been performed.

## Official Garmin SDK assessment

| SDK | Documented purpose | Relevance to this PWA |
| --- | --- | --- |
| [Health Standard SDK](https://developer.garmin.com/health-sdk/overview/) | Direct Android/iOS integration, device feature control and health data without Garmin servers | Most relevant official route to investigate for device control. Access requires an enterprise evaluation/license; the public page does not establish CIRQA or alarm CRUD support. It is not a browser SDK or public GATT protocol specification. |
| Health Companion SDK (same overview) | Android/iOS real-time sensor streams alongside Garmin Connect | Streaming is documented; alarm management is not established by the overview. |
| [Connect IQ SDK](https://developer.garmin.com/connect-iq/overview/) | Device apps, widgets, watch faces and data fields | A wearable app platform. CIRQA compatibility and access to its built-in alarms must not be assumed. The mobile companion SDK communicates with a Connect IQ app on a compatible device; it is not a generic band-management API. |
| [FIT JavaScript SDK](https://github.com/garmin/fit-javascript-sdk) | Browser/Node-compatible FIT data decoding and encoding | Useful for FIT structure, integrity validation and fixtures. It does not supply Garmin BLE session initialization or the settings-file upload protocol. Its public profile must be checked for the proprietary settings fields used by Gadgetbridge. |

The official SDKs can complement Gadgetbridge research, but no publicly inspected SDK establishes end-to-end CIRQA alarm management from a browser. Do not add a native SDK dependency to the static web app or claim that FIT support alone enables sync. No enterprise access has been requested. The public FIT SDK is used only as a development validation tool under its own FIT Protocol License.

## Original implementation checklist

1. Complete the current Garmin alarm read path, pairing/session initialization and protocol-test investigation. Pin downloaded sources to the same commit and establish license obligations before adapting implementation code.
2. Check whether the required transport works with Web Bluetooth's characteristic notification/write APIs. Browsers cannot request an Android-style MTU; respect their supported write sizes. Verify pairing through the supported OS/browser flow.
3. Implement session framing, bounded message reassembly, timeouts and response validation with fixtures from the source tests or user-provided captures. Keep local plans separate from confirmed device state.
4. Start with reading device identity and alarms. Confirm slot count, supported repeat modes and label support rather than assuming them from the local planner.
5. Implement explicit write synchronization only after a successful read. Preserve unsupported settings, require device acknowledgements and read back the resulting alarms. Never mark local plans as synced after merely sending a write.
6. Verify creation, editing, enabling/disabling and deletion on the actual CIRQA software 5.20. Test disconnects, rejected writes and reconnects. The Cloud machine does not have access to the user's Bluetooth radio.

The browser implementation below now provides this integration path. Its physical-device acceptance checks remain outstanding.

## Browser implementation

The implementation in `src/garmin/` now contains:

- `transport.ts`: explicit CIRQA chooser, Garmin ML service/characteristic discovery, client-scoped close/register, serialized 20-byte ATT writes, bounded COBS reassembly and cleanup on disconnect.
- `binary.ts`: checked binary readers/writers, FIT/GFDI CRC-16 and COBS frames.
- `protobuf.ts` and `client.ts`: capability and device-information exchange, negotiated GFDI packet sizes, bounded protobuf fragmentation, FileAccess V2 settings listing/pull, a plain ML transfer pipe with native zlib decompression, create/upload/chunk acknowledgements and sync-complete handling. No activity files are requested or marked synced. The client's capability reply advertises only the FIT link, sync, host-initiated sync, ML and SYNC_2 support used by the adapter; unsupported phone-service requests are not implemented.
- `fit.ts`: FIT file integrity validation, alarm records and legacy settings arrays, Monday-first day masks, once-only bit 128, preservation of unknown non-developer alarm fields, vibration for newly created CIRQA alarms and settings-file creation. The upload uses the same complete-list/renumbered-index strategy as Gadgetbridge. Last-alarm deletion uses an empty FIT settings update and is accepted by the UI only if read-back confirms no alarms.
- `sync.ts`: a confirmed in-memory snapshot, serialized operations, a fresh read and conflict check before mutation, and read-back comparison after upload. Local labels are never represented as band features.
- `band-ui.ts`: separate confirmed band alarms and local plans, direct band CRUD, disabled controls during operations, explicit deletion confirmation, visible failures and no automatic retries.

`tests/fixtures/band.ts` is a scripted GATT peer, not a radio emulator or an independent vendor implementation. Tests validate the real browser/client/transport flow against it, including fragmented protobuf replies and zlib settings transfer. Garmin's official JavaScript FIT SDK independently validates generated files in a development-only test; no official SDK code is included in the production bundle.

**Not yet verified:** physical pairing, settings-file listing/access, accepted capability flags, plain ML support, application-layer authentication requirements, complete-list replacement semantics and once-only behavior on CIRQA software 5.20. Reliable ML, realtime-settings alarms, application-layer secure sessions, big-endian alarm settings and compressed-timestamp settings records are explicitly unsupported. The adapter reports these cases instead of guessing or silently downgrading them.

### Hardware acceptance procedure

1. Open the deployed HTTPS app in Chrome on Android or a desktop with a Bluetooth adapter. Pause other companion apps and pair/select CIRQA. Verify that the app reports software 5.20 and reads the same alarm times/days/enabled states shown by Gadgetbridge (check the apps one at a time).
2. Create a vibration alarm a few minutes ahead, save and wait for read-back confirmation. Disconnect the PWA and verify the alarm in Gadgetbridge and on the band at the scheduled time.
3. Reconnect/read, edit its time and weekdays, then disable/re-enable it. Verify each result independently in Gadgetbridge after disconnecting the PWA.
4. Delete one of multiple alarms and confirm the others remain unchanged. Delete the last alarm and confirm the band reports no alarms; if the firmware retains an alarm, the PWA must show the read-back mismatch rather than success.
5. Change alarms using the other app between a PWA read and edit. The PWA must refresh and reject the stale write. Disconnect Bluetooth during a transfer; reconnect and read the actual state before another change.
6. If a step fails, retain the exact UI error and firmware/browser versions. Do not repeat an uncertain upload blindly or add speculative protocol commands. A real-device capture or authoritative protocol fixture is needed to diagnose firmware differences.

## Reusing an already permitted band

The transport accepts a `BluetoothDevice` previously returned by the current browser's `navigator.bluetooth.getDevices()`. This avoids a new `requestDevice()` chooser/scan; it still uses the ordinary GATT connection and Garmin handshake. On load, the UI lists previously permitted CIRQA devices without automatically connecting. It provides explicit reconnect, refresh, and first-permission chooser actions.

`getDevices()` is an origin-scoped browser permission list, not Android's bonded-device list. A device paired only through Android or Gadgetbridge will not appear without an initial website grant. First permission requires the browser chooser to discover the band, and subsequent connections still require a reachable, connectable band. No MAC address access, Android pairing reset, unpairing or permission bypass is used. If enumeration is unsupported or fails, the ordinary chooser remains available. Tests cover a remembered device reconnecting after reload without a chooser, empty/failed permission enumeration, and an unreachable remembered device.
