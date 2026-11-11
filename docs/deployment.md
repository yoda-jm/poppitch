# Deployment (private server)

The server only serves static files: the app and the generated packages. Nothing is uploaded
by the app; voices never leave the singers' devices.

## Layout on the server (`POPPITCH_DEPLOY_PATH`)

```
releases/<timestamp>/   app builds, last 5 kept
current -> releases/…   active release (atomic symlink)
arrangements/           packages (index.json + one folder per song)
uploads/                takes sent by singers (write-only over HTTP, created by the container)
image/                  nginx image build context
docker-compose.yml
.env                    POPPITCH_BASIC_AUTH_USER, POPPITCH_BASIC_AUTH_PASSWORD_HASH, POPPITCH_PORT
```

## First installation

1. Locally, in `.env`: `POPPITCH_DEPLOY_HOST=<ssh host>` (empty for a local/mounted path) and
   `POPPITCH_DEPLOY_PATH=<folder on the server>`.
2. `npm run publish:server` (builds, uploads the release, the packages and the image files).
3. On the server, in `POPPITCH_DEPLOY_PATH`, create `.env`:

   ```
   POPPITCH_BASIC_AUTH_USER=choeur
   POPPITCH_BASIC_AUTH_PASSWORD_HASH=<output of: openssl passwd -apr1>
   POPPITCH_PORT=8080
   ```

4. `docker compose up -d --build`
5. Put the HTTPS reverse proxy (or the platform's ingress) in front of the port. HTTPS is
   mandatory for the microphone.

## Updating

- New or changed songs: `npm run import -- …` then `npm run publish:server -- --no-build`.
- New app version: `npm run publish:server`.
- Songs removed locally are kept on the server unless `--prune` is given.
- `--dry-run` shows what would be transferred.

## Rollback

`npm run publish:server -- --rollback` switches `current` back to the previous release (a
symlink change; nginx serves it immediately).

## What the server enforces

- Basic auth on everything (one shared account).
- Content-Security-Policy (self only), `Permissions-Policy: microphone=(self)`, `nosniff`,
  `no-referrer`.
- Long cache for hashed assets and versioned packages, `no-cache` for `index.json` and the app
  shell.
- `import-report.json` and failed imports are never served.
- `/uploads/` accepts only `PUT` of `<name>.zip` (≤ 100 MB) from logged-in users; nothing there
  can be read, listed or deleted over HTTP. Fetch the files with `npm run uploads:fetch`
  (rsync over SSH into `out/uploads/`, ignored by git) and delete them on the server when done.

## Manifest app platform (`npm run deploy:vibe`)

For a host where a privileged timer turns `<root>/workspace/<folder>/.deploy.json` into a
container behind a TLS reverse proxy, and mounts `<root>/appdata/<name>` at the manifest's
`data` path. One command registers, publishes and verifies; it is idempotent.

1. In `.env`: `POPPITCH_VIBE_HOST` (ssh target), `POPPITCH_VIBE_ROOT` (platform folder),
   `POPPITCH_VIBE_DOMAIN` (apps domain), optionally `POPPITCH_VIBE_NAME` (default `poppitch`)
   and `POPPITCH_BASIC_AUTH_USER` / `POPPITCH_BASIC_AUTH_PASSWORD`. Without a password and
   without an existing one on the server, the script generates one and appends it to `.env`.
2. `npm run deploy:vibe` — then, on the server:
   - `appdata/<name>/` gets `.htpasswd`, `releases/`, `current`, `arrangements/` (same layout as
     above; the container reads them at `/srv/poppitch`);
   - `workspace/<name>/` gets the image context (flat `Dockerfile`, nginx config) and the
     manifest `{"type":"dockerfile","port":80,"public":true,"data":"/srv/poppitch"}`;
   - the platform publisher runs immediately; the app is at `https://<name>.<domain>`.
3. Updates: `npm run deploy:vibe` again (`--no-build` for songs only, `--prune` to delete songs
   removed locally). Rollback: `npm run deploy:vibe -- --rollback`.

The container takes its basic-auth file from `/srv/poppitch/.htpasswd` when no auth env vars are
given (the platform passes none). nginx reads it on each request: a new password applies at the
next deploy without a restart. Removing `workspace/<name>/.deploy.json` unpublishes the app; the
data store is kept.
