# I09 — Private server

**Status:** In progress (implemented, real-device checks pending) · **Depends on:** I04 (usable earlier for phone tests)

## Goal

The app and all generated songs are served over HTTPS from a private server,
reachable only by the choir, and updated with one command from the
organizer's machine.

## Scope

- A container image (or plain static folder) serving:
  - `/` → app build, with SPA fallback for deep links;
  - `/arrangements/` → the content of `POPPITCH_ARRANGEMENTS_DIR`.
- **Access control**: HTTP basic auth with one shared choir account by
  default, credentials from `.env` (hash only). The design keeps it
  replaceable by the hosting platform's auth later (D1).
- **Headers**:
  - strict CSP (self only, worker/worklet from self, no inline script);
  - `Permissions-Policy: microphone=(self)`;
  - COOP/COEP only if `SharedArrayBuffer` turned out to be needed (01 §4);
  - long `Cache-Control` for hashed app assets and versioned audio (`?v=`),
    and short for `index.json`.
- **Publish command**: `npm run publish` builds the app, then syncs `dist/`
  and the arrangements to `POPPITCH_DEPLOY_HOST:POPPITCH_DEPLOY_PATH`
  (rsync over SSH), uploading only changed files. Dry-run option.
- **Rollback**: the previous app build is kept server-side (`releases/`,
  symlink switch); `npm run publish -- --rollback`.
- `docs/deployment.md`: generic procedure with placeholders, no real host,
  domain or IP (D8).

- **Drop box for takes sent by singers** (added 2026-11-11): `PUT /uploads/<name>.zip`
  (name `[A-Za-z0-9_-]{8,100}.zip`, ≤ 100 MB), behind the same basic auth;
  nothing under `/uploads/` can be read, listed or deleted over HTTP. Files land
  in `<data>/uploads/` and are fetched with `npm run uploads:fetch` (rsync over
  SSH to `out/uploads/`).

## Out of scope

Integration with the existing hosting platform (later increment), user
accounts, uploads from the browser.

## Requirements

- **I09-R1** Without credentials, nothing is served: neither app, packages
  nor audio.
- **I09-R2** No request to any third-party origin (CSP + E2E check).
- **I09-R3** Packages are served with correct MIME types for the chosen
  codec, and range requests work (seeking in large files if streaming is
  ever used).
- **I09-R4** Publishing is idempotent and never deletes songs on the server
  that are missing locally unless `--prune` is given.

## Acceptance criteria

- **I09-A1** From an Android phone and an iPhone on mobile data: log in, pick
  Ref A, download, calibrate, sing, get the report.
- **I09-A2** A deep link to a song/part opens directly after login.
- **I09-A3** Rollback restores the previous build in under a minute.
- **I09-A4** Security headers checked with a header-inspection tool; results
  recorded here.

## Risks and open questions

- **I09-Q1** Hosting target: a dedicated container on the existing home
  server, or a static folder on the existing platform? The default is a
  self-contained container so it can move later.
- **I09-K1** Basic auth on iOS can re-prompt after the browser restarts.
  Acceptable for v1; a session cookie login page is the fallback.

## Validation log

| Date | Check | Result |
|---|---|---|
| 2026-11-11 | Container (local) | 401 without/with wrong credentials; 200 with; CSP, Permissions-Policy, nosniff, no-referrer on every response; JSON/MP3/JS MIME types; 206 range on MP3; import reports and failed imports 404; deep link → app. |
| 2026-11-11 | Publish (local target) | Two releases published, image built from the published folder, served, rollback switched `current` in seconds. |
| 2026-11-11 | Drop box (local container) | PUT 401 without credentials, 201 with, file intact; GET/DELETE 403, listing 404, bad names refused, 110 MB → 413; app and packages unaffected. E2E `send.spec.ts`: nothing sent before the click, zip holds take + comment + device. |
| 2026-11-11 | I09-A1/A2 | **Not verified yet**: no server configured; real phones over mobile data. |
