# Gadgetbridge adaptation

The Garmin Bluetooth transport, GFDI message layouts, FIT alarm schema and alarm upload flow in `src/garmin/` are adapted from [Gadgetbridge](https://codeberg.org/Freeyourgadget/Gadgetbridge), reference revision `23316add1db9e3275a9a25bf1161e9b771d9227f`.

Copyright (C) 2024–2026 Daniele Gobbetti, José Rebelo, Thomas Kuehne, Vadim Radu, beautiful_orca and other Gadgetbridge contributors. The common alarm weekday mapping originates from Gadgetbridge's Alarm model, Copyright (C) 2015–2024 Andreas Shimokawa, Carsten Pfeiffer, Dmitry Markin, José Rebelo.

Adapted sources include GarminSupport.onSetAlarms, CommunicatorV2, CobsCoDec, FileSyncServiceHandler, GFDIMessage and file-transfer messages, the Garmin protobuf schemas, and FitCodeGenerator's fit_profile.json. Implementations have been rewritten for browser TypeScript, bounded asynchronous operations and read-back verification. Android services, account integration and authentication workarounds are not included.

This application is distributed under the GNU Affero General Public License version 3 or (at your option) any later version. See LICENSE for the complete terms. Corresponding source, including build instructions and this notice, is available at https://github.com/eulercb/cirqa. The application links to this source in its footer. Garmin and CIRQA are trademarks of their respective owners; this is an independent project.

## Garmin FIT SDK (development only)

`@garmin/fitsdk` is used by tests to validate generated FIT files. Copyright Garmin International, Inc.; subject to Garmin's [FIT Protocol License](https://github.com/garmin/fit-javascript-sdk/blob/main/LICENSE.txt). It is not included in the application bundle, and its implementation has not been copied into the application's codec. Its license is separate from the application's AGPL license.
