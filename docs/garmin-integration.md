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

## Current blocker

Requests to current upstream on `codeberg.org` return HTTP 403 from the Cloud environment's outbound policy. A restricted-network draft adding just `codeberg.org`, preserving package-manager presets, has been saved. Saving the draft does not apply it to this machine. Apply that change in environment settings, then retry the source fetch. Publication is separate and saves the access requirement for future tasks.

Alternatively, the user can supply the source archive for the Gadgetbridge version they use. Record its version/commit and license before adapting implementation code.

## Next implementation checks

1. Inspect the current CIRQA coordinator, Garmin alarm read/write handlers, pairing/session initialization and protocol tests. Establish the source commit and license obligations.
2. Check whether the required transport works with Web Bluetooth's characteristic notification/write APIs. Browsers cannot request an Android-style MTU; respect their supported write sizes. Verify pairing through the supported OS/browser flow.
3. Implement session framing, bounded message reassembly, timeouts and response validation with fixtures from the source tests or user-provided captures. Keep local plans separate from confirmed device state.
4. Start with reading device identity and alarms. Confirm slot count, supported repeat modes and label support rather than assuming them from the local planner.
5. Implement explicit write synchronization only after a successful read. Preserve unsupported settings, require device acknowledgements and read back the resulting alarms. Never mark local plans as synced after merely sending a write.
6. Verify creation, editing, enabling/disabling and deletion on the actual CIRQA software 5.20. Test disconnects, rejected writes and reconnects. The Cloud machine does not have access to the user's Bluetooth radio.

Until this is complete, the app remains a local alarm planner. It does not manage active alarms on the band.
