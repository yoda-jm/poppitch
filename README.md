# PopPitch (working name)

A web app for choir singers: pick a song and your part, sing along with the
other parts in your headphones, then see **how** each note was attacked,
sustained and placed in time (pitch and tempo) — without judgement, and with
the uncertainty of each measurement shown.

All audio processing happens in the browser. No voice is ever sent to a
server.

## Status

v1 increments I01–I09 implemented; see [`specs/`](specs/README.md) for what is verified and
what still needs real-device testing. Setup and commands: [`docs/dev-setup.md`](docs/dev-setup.md).
Deployment: [`docs/deployment.md`](docs/deployment.md).

Quick start:

```sh
npm ci
cp .env.example .env    # point POPPITCH_TRACKS_DIR to your scores
npm run import -- --all
npm run dev             # http://localhost:5173
```

The original brief is kept in
[`docs/PopPitch-Claude-Code-Spec.md`](docs/PopPitch-Claude-Code-Spec.md); where
they differ, the specs win.

## Repository layout

| Path | Purpose | Committed |
|---|---|---|
| `specs/` | Scope, architecture, references, increments | yes |
| `docs/` | Original brief, operations documentation | yes |
| `fixtures/scores/` | **Synthetic** scores written for tests | yes |
| `tracks/` | Source scores dropped locally | **no** |
| `out/` | Generated packages (timeline + audio) | **no** |
| `certs/` | Dev HTTPS certificates | **no** |
| `.env` | Local configuration (see `.env.example`) | **no** |

**Rule:** no scores, no audio files and no identifying information (people's
names, personal paths, domains, IP addresses, e-mails) in the repository.
Anything local goes through `.env` or the ignored folders.

## Prerequisites (machine that imports songs)

- Node.js 24+ and npm 11+
- MuseScore Studio 4.x command line (`mscore`), usable headless
  (`QT_QPA_PLATFORM=offscreen`)
- FluidSynth and a General MIDI soundfont (piano rendering)
- `lame` (MP3 encoding) and ffmpeg (audio checks)

Licence: GPL-2.0-or-later (the pitch analyzer is ported from Performous).

## Third-party components shipped to the browser

- FluidSynth compiled to WebAssembly (LGPL-2.1-or-later), through js-synthesizer
  (BSD-3-Clause): renders slowed speeds from the MIDI. Unmodified npm builds; sources at
  https://github.com/FluidSynth/fluidsynth and https://github.com/jet2jet/js-synthesizer.
- Signalsmith Stretch (MIT): slows down a recorded take when it is replayed at another speed.
- The sound font served with the songs is a subset of FluidR3_GM (MIT), made by the importer
  with spessasynth_core (Apache-2.0).
