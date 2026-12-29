# CIRQA

A lightweight, installable alarm planner for the CIRQA smart band. Built with TypeScript, Vite and Workbox, deployed as a static PWA on GitHub Pages.

## Current capabilities

- Create, edit, delete and enable/disable alarm plans.
- Select repeat days, or plan a single next occurrence; display the next planned time in the device's local timezone.
- Keep plans in local browser storage, including offline after the initial successful load.
- Install through supported browsers; responsive phone and desktop layout.

**Band integration is pending.** This version does not pair with a band, read its existing alarms, write alarms, or deliver notifications/vibrations. Local plans are not a backup of the band's actual alarm state. A once-only plan is not automatically disabled after its time passes, because nothing executes it. Next occurrence is a planning preview. Clearing browser/site storage deletes local plans. Different browsers and installations do not share storage.

The target is confirmed as Garmin CIRQA Smart Band, software 5.20. The user reports working alarm control in Gadgetbridge. Current Gadgetbridge source confirms CIRQA support and FIT-based alarm uploads. Session handling, alarm reads and hardware validation remain to implement; see [integration research](docs/garmin-integration.md). Web Bluetooth requires HTTPS and a compatible browser (typically Chrome on Android/desktop); iOS Safari does not support Web Bluetooth. A PWA does not bypass browser restrictions. Do not guess Bluetooth write commands.

## Develop

Use Node.js 24 and npm 11 (see `.nvmrc`). No backend, database or credentials are required for local development.

```sh
npm ci
npm run dev
```

For a restricted writable home, set `npm_config_cache=/workspace/.npm` before npm commands. The app runs on port 5173 by default. Do not expose the Vite development server as a production service.

```sh
npm run build
npx playwright install chromium
npm test
npm run preview -- --port 4173
```

`npm test` starts a production preview automatically. On Linux it uses `/usr/bin/chromium` locally; set `CHROMIUM_PATH` to another installed executable if necessary. CI uses the Playwright-managed browser. The suite exercises CRUD, repeat selection, persistence, offline reload/editing, mobile layout, storage failures and text escaping. Build output is in `dist/`. Build-only dependency overrides keep glob/minimatch on patched releases; the production service-worker build is verified with these versions.

The service worker caches the application shell, not external APIs. A new worker activates after existing app windows close, so reopen the app to receive an update. App icons and fonts work offline; no third-party runtime resources are needed.

## GitHub Pages and domain

`.github/workflows/pages.yml` builds, tests and deploys on every push to `main`. It can also be triggered manually. Pages must use **GitHub Actions** as its build source. The `github-pages` environment must permit deployments from `main`.

The production domain is **https://cirqa.zen.dev.br**. `public/CNAME` is included in every build; the repository Pages custom domain must also be set to `cirqa.zen.dev.br` (the CNAME artifact alone does not configure an Actions-based Pages site).

The DNS CNAME should target `eulercb.github.io` without a scheme or path. Keep HTTPS enforcement enabled when GitHub finishes provisioning the domain certificate. DNS and certificate issuance may take time. If GitHub requests domain ownership verification, add the TXT record shown in GitHub Settings → Pages. Never add authentication tokens to this repository.

This app is configured for the custom domain root, not a `/cirqa/` subpath. If removing the custom domain, adjust Vite's base, manifest paths, icon paths and service worker registration/scope accordingly.
