# PopPitch (working name)

A web app for choir singers: pick a song and your part, sing along with the
other parts in your headphones, then see **how** each note was attacked,
sustained and placed in time (pitch and tempo) — without judgement, and with
the uncertainty of each measurement shown.

All audio processing happens in the browser. No voice is ever sent to a
server.

## Status

Specification phase. The incremental specs live in [`specs/`](specs/README.md).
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
- ffmpeg (encoding and audio checks)

Commands (`npm run import`, `npm run dev`, ...) arrive with increments I01–I03.
