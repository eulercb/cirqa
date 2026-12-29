# CIRQA

An installable, offline-capable alarm manager for the **Garmin CIRQA Smart Band**, targeting software **5.20**. Built with TypeScript, Vite and Workbox and deployed as a static PWA.

## Bluetooth alarm management

1. Open the app over HTTPS in a browser with Web Bluetooth, such as Chrome on Android or desktop. **Safari on iPhone does not support Web Bluetooth.** Installing a PWA does not change browser support.
2. Keep CIRQA nearby, put it into its pairing/discovery mode, and pause Gadgetbridge or Garmin Connect so another app is not using the connection. Complete any pairing prompt from your operating system.
3. Choose **Connect band**, then select **CIRQA Smart Band** in the browser chooser. The app reads the band automatically. **Read from band** refreshes the list.
4. In **On your band**, use **Add band alarm**, edit, enable/disable, or delete. Saving sends the band its updated alarm settings, then reads the settings back. A successful write acknowledgement alone is never displayed as verified success.
5. Keep the app open through the operation. Use **Disconnect** before returning to Gadgetbridge or Garmin Connect.

Before each mutation, the app re-reads the band and checks that its settings have not changed since the displayed snapshot. Conflicts refresh the list and stop the write. Rejected or interrupted transfers leave the state unconfirmed until another successful read. There is no automatic retry of an uncertain write. Up to 10 alarms can be managed; the firmware confirms the actual supported settings. Labels remain local because CIRQA has no screen. Times use the band's local clock; this app does not adjust that clock.

**Hardware validation is still required.** The implementation is tested against a scripted GATT peer and Garmin's official FIT decoder, not a physical CIRQA. The peer validates the implemented message sequence but is not independent evidence that firmware 5.20 supports every step. In particular, deletion of the last alarm and settings-file exposure must be checked on hardware. If the band returns different settings after an upload, the app shows those actual settings and reports the mismatch.

This initial adapter supports Garmin ML/GFDI, FileAccess V2 reads with zlib-compressed settings, and FIT settings uploads. It deliberately fails without writing if the band does not expose readable settings, reports ambiguous settings files, or requires reliable ML (MLR), an application-layer secure session, or the realtime-settings alarm API. OS-managed Bluetooth pairing remains in place. It does not reset/unpair the band, provide authentication workarounds, or fetch/archive activity or health data. See [protocol details and hardware checks](docs/garmin-integration.md).

## Local plans and offline use

**Local plans** are separate browser-only drafts. They never automatically replace the band's alarms. Use the controls in **On your band** to manage active band alarms. Clearing site storage deletes local plans; different browsers do not share them. Once-only local plans show the next occurrence as a preview and do not execute notifications or vibration.

After the first successful load, the app shell and local plans work offline. Bluetooth operations do not require an internet connection, but they do require the nearby band and browser permission. Confirmed band snapshots are held only in memory and cleared on disconnect. New service workers activate after existing app windows close; reopen the app to receive an update.

## Develop and test

Use Node.js 24 (`.nvmrc`) and npm 11. No backend, database, secrets or Garmin account is required.

```sh
npm ci
npm run dev
```

If the home directory is not writable, set `npm_config_cache=/workspace/.npm` before npm commands. Development defaults to port 5173.

```sh
npm run build
npx playwright install chromium
npm test
npm run preview -- --port 4173
```

`npm test` starts a production preview automatically. Locally it uses `/usr/bin/chromium`; set `CHROMIUM_PATH` to another installed executable. CI installs Playwright's managed Chromium. Tests cover local CRUD/offline storage, Garmin framing, FIT encoding/checksums, independent official FIT SDK validation, fragmented GATT notifications, settings transfer, actual UI CRUD against a scripted Bluetooth peer, conflicts, cancellation, rejected and unapplied uploads, corruption and disconnects. The scripted peer uses the minimum 20-byte ATT payload. No hardware tests have been run.

`@garmin/fitsdk` is a **development-only validation tool** under Garmin's FIT Protocol License. It is not bundled with or copied into the app. The application uses its own FIT codec. Build-only glob/minimatch overrides keep those dependencies on patched releases. Output is in `dist/`.

## Deployment

`.github/workflows/pages.yml` builds, tests and deploys every push to `main`, and supports manual dispatch. In repository **Settings → Pages**, select **GitHub Actions** as the source and set the custom domain to **cirqa.zen.dev.br**. The `github-pages` environment must permit deployment from `main`.

`public/CNAME` is copied into the build. The DNS CNAME should point `cirqa.zen.dev.br` to `eulercb.github.io`, without a scheme or path. Enable HTTPS enforcement after GitHub provisions the certificate. The artifact's CNAME alone does not configure a custom domain for Actions-based Pages. If GitHub requests domain verification, add its displayed TXT record. Do not store access tokens in the repository.

The app uses the custom domain root, not `/cirqa/`. Removing that domain requires updating Vite's base, manifest paths, icon URLs and service worker registration/scope.

## License

AGPL-3.0-or-later. Garmin protocol code is adapted from Gadgetbridge with attribution in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The app footer links to its corresponding source. See [LICENSE](LICENSE). This project is independent of Garmin.
