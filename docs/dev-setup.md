# Development setup

## Prerequisites

- Node.js 24+, npm 11+
- MuseScore Studio 4.x (`mscore`), FluidSynth, a General MIDI soundfont, `lame`, ffmpeg
- Google Chrome (end-to-end tests use the system Chrome through Playwright's `chrome` channel)

This project pins Vite 7 / Vitest 3: newer versions ship a native bundler binary that needs
AVX2, which older CPUs lack.

## First run

```sh
npm ci
cp .env.example .env          # then set POPPITCH_TRACKS_DIR to the folder with the .mscz files
                              # (or try the demo: npm run import -- fixtures/scores/demo-frere-jacques.musicxml)
npm run import -- --all       # or: npm run import -- "Some song.mscz" / --ref A
npm run dev                   # http://localhost:5173 (the mic works on localhost)
```

## Testing on a phone (HTTPS on the LAN)

The microphone requires HTTPS outside `localhost`.

```sh
npm run dev:cert -- 192.168.x.y   # the computer's LAN address
```

Then set in `.env`:

```
POPPITCH_DEV_HOST=0.0.0.0
POPPITCH_DEV_HTTPS_CERT=./certs/dev-cert.pem
POPPITCH_DEV_HTTPS_KEY=./certs/dev-key.pem
```

Open `https://192.168.x.y:5173` on the phone and accept the certificate warning once. For a
faster, production-like build use `npm run serve` (port 4173 by default, same certificate).

Trusting a proper local CA (mkcert) removes the warning; on iOS it requires installing and
enabling the CA profile in Settings → General → About → Certificate Trust Settings.

## Commands

| Command | What |
|---|---|
| `npm run import -- <file…> \| --all \| --ref A` | Import scores into `out/arrangements` (`--no-audio`, `--allow-offset`, `--keep-audio`, `--index-only`). `--all` takes one file per song: `.mscz` over `.mxl` over `.musicxml` over `.xml` (plain `.xml` only if it is MusicXML) |
| `npm run dev` | Dev server (serves `/arrangements` from `POPPITCH_ARRANGEMENTS_DIR`) |
| `npm run serve` | Production build + preview |
| `npm test` | Unit and integration tests (Vitest; importer tests need `mscore`) |
| `npm run e2e` | Browser tests (Playwright, system Chrome, fake microphone) |
| `npm run lint` / `npm run typecheck` / `npm run build` | Quality gates |
| `npm run fixtures` | Regenerate the synthetic MusicXML fixtures |
| `npm run upload` | Send the packages to a server (`POPPITCH_URL`, `POPPITCH_API_TOKEN`; `--prune`, `--dry-run`); see `adding-songs.md` |
| `npm run publish:server` | Deploy over SSH (see `deployment.md`) |
