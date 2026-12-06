# I09 — Private server

**Status:** In progress (implemented, real-device checks pending) · **Depends on:** I04 (usable earlier for phone tests)

## Goal

The app and all generated songs are served over HTTPS from a private server,
reachable only by the choir, and updated with one command from the
organizer's machine.

## Scope

- A container image serving (since 2026-12-06 a small Node server without
  dependencies, `apps/server`, instead of nginx):
  - `/` → app build, with SPA fallback for deep links (public: it holds no song);
  - `/arrangements/` → the content of `POPPITCH_ARRANGEMENTS_DIR`, signed-in
    singers only;
  - `/api/` → the login.
- **Access control** (2026-12-06, same model as PopRecord, replacing HTTP basic
  auth): one shared **group password** opens a session, then the singer
  **picks their name** in a list. **Admins** (names flagged admin, or anyone
  with the **admin password**) manage the list in the app (add, rename,
  colour, admin flag, delete). Picking an admin's name asks for the admin
  password (optional: without it, the session is an ordinary singer's).
  Sessions are HttpOnly signed cookies (120 days, SameSite=Lax, Secure behind
  HTTPS); 8 wrong passwords in a minute from one address are throttled.
  Secrets live in `<data>/auth/config.json` (scrypt hashes + session key,
  written by the deploy scripts from `.env`); names in `<data>/auth/singers.json`.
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
  (name `[A-Za-z0-9_-]{8,100}.zip`, ≤ 100 MB), signed-in singers only, stored
  as `<name-slug>--<name>.zip` (the zip's `sent.json` also holds the name);
  nothing under `/uploads/` can be read, listed or deleted over HTTP. Files land
  in `<data>/uploads/` and are fetched with `npm run uploads:fetch` (rsync over
  SSH to `out/uploads/`).

## Out of scope

Integration with the existing hosting platform (later increment), user
accounts, uploads from the browser.

## Requirements

- **I09-R1** Without the login (group password and a name), no song is
  served: neither packages nor audio; the drop box refuses takes. The app
  itself is public.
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
- **I09-K1** Basic auth on iOS could re-prompt after the browser restarts:
  replaced by the cookie login (2026-12-06).

## Validation log

| Date | Check | Result |
|---|---|---|
| 2026-11-11 | Container (local) | 401 without/with wrong credentials; 200 with; CSP, Permissions-Policy, nosniff, no-referrer on every response; JSON/MP3/JS MIME types; 206 range on MP3; import reports and failed imports 404; deep link → app. |
| 2026-11-11 | Publish (local target) | Two releases published, image built from the published folder, served, rollback switched `current` in seconds. |
| 2026-11-11 | Drop box (local container) | PUT 401 without credentials, 201 with, file intact; GET/DELETE 403, listing 404, bad names refused, 110 MB → 413; app and packages unaffected. E2E `send.spec.ts`: nothing sent before the click, zip holds take + comment + device. |
| 2026-11-11 | I09-A1/A2 | **Not verified yet**: no server configured; real phones over mobile data. |
