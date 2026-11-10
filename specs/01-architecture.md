# 01 — Architecture

## 1. Overview

Two halves that only meet through static files:

```
 Organizer machine (offline)                     Private server (static)          Singer's browser
 ───────────────────────────                     ───────────────────────          ────────────────
 tracks/*.mscz                                   /            (app build)         React UI
      │                                          /arrangements/index.json            │
      ▼                                          /arrangements/<id>/...              ▼
 importer (Node CLI)                                     ▲                     Web Audio playback
  ├─ mscore → .musicxml .mid .mpos                       │                     AudioWorklet capture
  ├─ build timeline, validate                    copy / sync                   Worker: pitch + analysis
  ├─ fluidsynth → per-part piano WAV ──┐                 │                     IndexedDB: takes, settings
  └─ ffmpeg → encoded audio ───────────┴──► out/arrangements/
```

- The **importer** runs on the organizer's machine. It needs MuseScore 4,
  FluidSynth, a soundfont and ffmpeg. It is the only place that reads scores.
- The **app** is a static bundle. It never parses scores; it reads JSON and
  audio produced by the importer.
- **No application server.** The private server only serves files (with
  access control, I09).

## 2. Stack

| Concern | Choice | Notes |
|---|---|---|
| Language | TypeScript, `strict` | Shared by importer and app. |
| App | React + Vite | Static build. |
| Validation | Zod | One schema package, used by importer (write) and app (read). |
| Unit/integration tests | Vitest | DSP and analysis run in Node on synthetic PCM. |
| E2E tests | Playwright (Chromium) | Fake mic via `--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<wav>`. |
| Lint/format | ESLint + Prettier | |
| Storage | IndexedDB (thin wrapper) | Takes, calibration profiles, settings. |
| Rendering of notes/trace | Canvas 2D, own code | Chart libraries are too heavy for a 60 fps scrolling view on phones. |
| Pitch detection | Behind an interface; MPM and YIN candidates | Choice made by spike I05-S1 (accuracy, CPU on a mid-range phone). |
| Importer binaries | `mscore`, `fluidsynth`, `ffmpeg` | Paths from `.env`. |

Dependencies are kept minimal. Each new runtime dependency is justified in
the increment that adds it (size, maintenance, licence).

## 3. Code layout (npm workspaces)

```
packages/
  schema/        # Zod schemas + TS types of the package format (02)
  core/          # pure TS, no DOM: pitch detectors, analysis, timing, diagnostics
apps/
  web/           # React app
    src/
      app/       # shell, routes, config, i18n setup
      i18n/      # fr.json (+ en.json later)
      ui/        # screens and components
      audio/     # AudioContext, clock, multi-track player, capture worklet, devices
      workers/   # pitch/analysis worker entry points (thin wrappers over core)
      storage/   # IndexedDB access, export/delete
      render/    # canvas piano-roll, trace, annotations
tools/
  importer/      # CLI: score -> package
fixtures/
  scores/        # hand-written synthetic MusicXML (committed)
  expected/      # expected importer outputs for those fixtures (committed)
```

Rule: `packages/core` must not import from `apps/` or use browser globals, so
that every DSP and analysis function runs under Vitest with generated signals.

## 4. Threads in the browser

| Thread | Work | Must not |
|---|---|---|
| Main | UI, canvas drawing (`requestAnimationFrame`), scheduling playback | Do any per-sample audio work. |
| AudioWorklet | Copy mic frames + their frame index into chunks; post them out | Allocate per block, run pitch detection. |
| Worker "pitch" | Live pitch on incoming chunks, post ~50 observations/s | Block on the UI. |
| Worker "analysis" | Offline analysis of a finished take (I06) | Run during playback if it causes glitches on phones (measure). |

Transport from the worklet: `MessagePort` with transferable buffers by
default. `SharedArrayBuffer` ring buffer only if measurements show the need;
it requires cross-origin isolation headers (COOP/COEP) from the server (I09).

## 5. Configuration

- Importer: environment variables from `.env` (see `.env.example`).
- App: build-time `VITE_*` variables (name, default locale, arrangements base
  URL) plus a runtime `config.json` served next to the app for anything that
  should change without rebuilding (display name, colours).
- Branding tokens (name, colours, icon) live in one place and are never
  hard-coded in components.

## 6. Browser targets

| Platform | Browser | Priority |
|---|---|---|
| Android | Chrome | Must |
| iOS 17+ | Safari | Must |
| Desktop | Chrome / Edge | Must |
| Desktop | Firefox | Should |
| macOS | Safari | Should |

Known platform constraints to design for:

- **Secure context.** `getUserMedia` requires HTTPS (or `localhost`).
- **Autoplay.** The `AudioContext` is created or resumed only inside a user
  gesture.
- **iOS audio session.** When the mic is active, iOS may switch routing and
  lower playback volume. Use `navigator.audioSession.type = "play-and-record"`
  where available and test with headsets.
- **Processing flags.** `echoCancellation`, `noiseSuppression` and
  `autoGainControl` may be ignored. Read back `track.getSettings()` and show
  what is actually applied.
- **Latency APIs.** `AudioContext.outputLatency` and track settings `latency`
  are not available everywhere; treat them as hints.
- **Screen wake lock.** The screen must not sleep during a take
  (Screen Wake Lock API where available).

## 7. Security and privacy

- No third-party scripts, fonts or analytics. Everything is self-hosted.
- Strict Content-Security-Policy (I09); workers and worklets loaded from the
  same origin.
- Mic audio and pitch traces never leave the device. An E2E test asserts that
  no request is made during a take (I06).
- Stored takes can be listed, exported and deleted (I08).

## 8. Performance budgets (initial, to be measured)

| Item | Budget |
|---|---|
| JS bundle (gzip, without workers) | < 250 kB |
| Live pitch latency (sound → trace on screen) | < 100 ms on a mid-range phone |
| Decoded audio held in memory during a take | ≤ 2 mono tracks of the song length |
| Analysis of a 3-minute take | < 10 s on a mid-range phone |
| Dropped audio frames during playback | 0 audible glitches over a full song |
