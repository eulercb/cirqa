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

The official SDKs can complement Gadgetbridge research, but no publicly inspected SDK establishes end-to-end CIRQA alarm management from a browser. Do not add a native SDK dependency to the static web app or claim that FIT support alone enables sync. No SDK license has been accepted and no enterprise access has been requested.

## Next implementation checks

1. Complete the current Garmin alarm read path, pairing/session initialization and protocol-test investigation. Pin downloaded sources to the same commit and establish license obligations before adapting implementation code.
2. Check whether the required transport works with Web Bluetooth's characteristic notification/write APIs. Browsers cannot request an Android-style MTU; respect their supported write sizes. Verify pairing through the supported OS/browser flow.
3. Implement session framing, bounded message reassembly, timeouts and response validation with fixtures from the source tests or user-provided captures. Keep local plans separate from confirmed device state.
4. Start with reading device identity and alarms. Confirm slot count, supported repeat modes and label support rather than assuming them from the local planner.
5. Implement explicit write synchronization only after a successful read. Preserve unsupported settings, require device acknowledgements and read back the resulting alarms. Never mark local plans as synced after merely sending a write.
6. Verify creation, editing, enabling/disabling and deletion on the actual CIRQA software 5.20. Test disconnects, rejected writes and reconnects. The Cloud machine does not have access to the user's Bluetooth radio.

Until this is complete, the app remains a local alarm planner. It does not manage active alarms on the band.
