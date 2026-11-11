# Deployment (private server)

The server only serves static files: the app and the generated packages. Nothing is uploaded
by the app; voices never leave the singers' devices.

## Layout on the server (`POPPITCH_DEPLOY_PATH`)

```
releases/<timestamp>/   app builds, last 5 kept
current -> releases/…   active release (atomic symlink)
arrangements/           packages (index.json + one folder per song)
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
