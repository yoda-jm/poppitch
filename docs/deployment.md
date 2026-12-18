# Deployment over SSH (the original group's scripts)

The supported way to run PopPitch is the Docker image, with songs sent by `npm run upload`: see
[self-hosting.md](self-hosting.md). This page describes the two scripts the original group uses,
kept as examples: `publish:server` copies everything over SSH (rsync) to a folder served by the
image in `deploy/`, and `deploy:vibe` targets a small self-made Docker platform.

The server (`apps/server`, Node without dependencies) serves the app, the generated packages
and the take drop box behind the choir's login: a group password, then each singer picks their
name; admins manage the names in the app. Voices never leave the singers' devices unless they
send a take.

## Layout on the server (`POPPITCH_DEPLOY_PATH`)

```
releases/<timestamp>/   app builds, last 5 kept
current -> releases/…   active release (atomic symlink)
arrangements/           packages (index.json + one folder per song)
uploads/                takes sent by singers (write-only over HTTP, written by the server)
auth/config.json        login secrets: scrypt hashes + session key (written by the scripts)
auth/singers.json       the names singers pick from (managed in the app by the admins)
image/                  Dockerfile + server/ (image build context)
docker-compose.yml
.env                    POPPITCH_PORT (optional)
```

## First installation

1. Locally, in `.env`: `POPPITCH_DEPLOY_HOST=<ssh host>` (empty for a local/mounted path) and
   `POPPITCH_DEPLOY_PATH=<folder on the server>`.
2. `npm run publish:server` (builds, uploads the release, the packages, the image files and
   `auth/config.json`; the group and admin passwords come from the local `.env`, generated
   there if missing).
3. `docker compose up -d --build`
4. Open the app, enter the admin password, then add the names in Admin.
5. Put the HTTPS reverse proxy (or the platform's ingress) in front of the port. HTTPS is
   mandatory for the microphone.

## Updating

- New or changed songs: `npm run import -- …` then `npm run publish:server -- --no-build`.
- New app version: `npm run publish:server`.
- Songs removed locally are kept on the server unless `--prune` is given.
- `--dry-run` shows what would be transferred.

## Rollback

`npm run publish:server -- --rollback` switches `current` back to the previous release (a
symlink change; the server serves it immediately).

## What the server enforces

- Login on the songs and the drop box (group password, then a name); the app shell is public.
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
   and `POPPITCH_GROUP_PASSWORD` / `POPPITCH_ADMIN_PASSWORD`. Missing ones are generated and
   appended to `.env`.
2. `npm run deploy:vibe` — then, on the server:
   - `appdata/<name>/` gets `auth/config.json`, `releases/`, `current`, `arrangements/` (same
     layout as above; the container reads them at `/srv/poppitch`);
   - `workspace/<name>/` gets the image context (`Dockerfile`, `server/`) and the manifest
     `{"type":"dockerfile","port":8080,"public":true,"data":"/srv/poppitch"}`;
   - the platform publisher runs immediately; the app is at `https://<name>.<domain>`.
3. Updates: `npm run deploy:vibe` again (`--no-build` for songs only, `--prune` to delete songs
   removed locally). Rollback: `npm run deploy:vibe -- --rollback`.

The server re-reads `auth/config.json` when it changes: a new password applies at the next
deploy without a restart (existing sessions stay valid; change `POPPITCH_SESSION_KEY` to sign
everyone out). Removing `workspace/<name>/.deploy.json` unpublishes the app; the
data store is kept.
