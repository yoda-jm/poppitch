# I01 — Foundation

**Status:** In progress (implemented, real-device checks pending) · **Depends on:** — 

## Goal

A project that installs, lints, tests, builds and serves an empty app shell
over HTTPS on the LAN, so that a phone can open it from the first increment
onwards.

## Scope

- npm workspaces layout from 01 §3 (`packages/schema`, `packages/core`,
  `apps/web`, `tools/importer`), all TypeScript `strict`.
- ESLint + Prettier, Vitest, Playwright (Chromium) wired, each with one
  trivial test.
- `.env` loading for tools; `VITE_*` for the app.
- App shell: header with configurable name, bottom navigation (Songs ·
  Practice · My takes · Settings) with empty states, French strings from
  `i18n/fr.json`.
- Dev server on `POPPITCH_DEV_HOST:POPPITCH_DEV_PORT` with HTTPS from
  `POPPITCH_DEV_HTTPS_CERT/KEY`.
- A "diagnostics" page (hidden from the main navigation) that shows:
  - secure context;
  - `AudioContext` sample rate, `baseLatency`, `outputLatency`;
  - available APIs: AudioWorklet, wake lock, `navigator.audioSession`,
    `setSinkId`.

## Out of scope

Any audio feature beyond the capability report.

## Requirements

- **I01-R1** `npm ci && npm run lint && npm test && npm run build` succeed
  from a clean clone with no `.env`.
- **I01-R2** No UI string is hard-coded in components; a lint rule or test
  catches literal strings in JSX.
- **I01-R3** Name, title, theme colours and icon come from one branding
  config. Light and dark themes follow `prefers-color-scheme`.
- **I01-R4** `npm run dev` serves over HTTPS when the cert/key variables are
  set; otherwise HTTP on localhost with a console note explaining why the mic
  will not work from another device.
- **I01-R5** `docs/dev-setup.md` explains how to create a LAN certificate
  with mkcert and trust it on Android and iOS.

## Technical notes

- Keep workspaces flat; no monorepo tool beyond npm.
- Playwright config ships the fake-mic flags (used from I05), disabled until
  needed.

## Acceptance criteria

- **I01-A1** R1 verified on a clean clone.
- **I01-A2** The shell opens on an Android phone and an iPhone over HTTPS on
  the LAN; the diagnostics page reports "secure context: yes".
- **I01-A3** Changing `VITE_APP_NAME` changes the displayed name without a
  code change.

## Tests

Unit: config loading. E2E: shell loads, navigation works, no console error.

## Risks and open questions

- **I01-K1** Trusting a local CA on iOS is fiddly. Fallback: test phones
  through the private server once I09 exists.

## Validation log

| Date | Check | Result |
|---|---|---|
| 2026-11-11 | I01-A1 | `npm run lint`, `typecheck`, `test`, `build` pass. Vite 7 / Vitest 3 pinned (no AVX2 on the dev CPU). |
| 2026-11-11 | I01-A3 | App name from `/config.json` (runtime) or `VITE_APP_NAME`. |
| 2026-11-11 | I01-A2 | **Not verified yet**: needs a real Android phone and iPhone. `npm run dev:cert` creates a LAN certificate. |
