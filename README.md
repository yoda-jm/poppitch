# PopPitch

[![CI](https://github.com/yoda-jm/poppitch/actions/workflows/ci.yml/badge.svg)](https://github.com/yoda-jm/poppitch/actions/workflows/ci.yml)
[![License: AGPL v3](https://img.shields.io/badge/license-AGPL--3.0--or--later-blue.svg)](LICENSE)

**Check your choir part, note by note.** PopPitch is a self-hosted web app for a vocal group:
a singer picks a song and their part, sings along with the other parts in their headphones,
and then sees **how** each note was attacked, held and placed in time, without judgement and
with the uncertainty of each measurement shown.

Website: <https://yoda-jm.github.io/poppitch/>

![Practice: the notes scroll on a piano-roll highway, the voice is drawn live over them](docs/images/practice.png)

> The interface is in English and French (the browser's language by default, a drop-down with a
> flag to switch); code, API and documentation are in English.

## What it does

- **Songs straight from MuseScore.** The arranger keeps writing scores in
  [MuseScore Studio](https://musescore.org/). The importer turns each `.mscz` (or MusicXML) into a
  song package: one line per part, lyrics, repeats and D.S./coda unrolled, tempo and meter
  changes, dynamics, and piano renders of every part and of every part minus one.
- **Practice.** The notes scroll on a horizontal highway with a piano keyboard; the singer's
  voice is drawn live over them, latency-compensated. Listen first (your part audible), then
  check (your part muted, the others audible). Whole song or a range of bars, count-in, starting
  note, loop, and any speed from 50 to 100 % (rendered in the browser from the MIDI).
- **Report.** For each note: attack (from below, from above, direct, and by how much), time to
  settle, intonation while held, early or late entries, missed notes, octave errors, and "can't
  tell" when the signal does not support a conclusion. Replay a passage, slower if you like.
- **Vocal and body percussion.** A beatbox or body-percussion part is practised for its
  rhythm: its notes sit on lanes named after the sounds of the drum set (kick, snare, hi-hat…),
  and the report judges the timing of each hit.
- **Admin.** The names singers pick from, and per song which parts are sung, their names, and
  how the versions of one song are grouped in the list. Interface in English and French.
- **Private by design.** All audio processing happens in the browser: no voice is sent anywhere
  unless the singer chooses to send a take to the organiser (a write-only drop box).
- **Set up once per device.** A guided calibration measures the latency of the headset and
  microphone; takes and settings stay on the device.

Access is deliberately simple: one **group password** shared with the singers, who then pick
their name; an **admin password** (or single-use admin links by e-mail) to manage the names; an
**API token** for the tool that sends songs. It is meant for a group of people who trust each
other.

![Report: per-note attack, settling and intonation](docs/images/report.png)

## Try it in two minutes

```bash
git clone https://github.com/yoda-jm/poppitch.git && cd poppitch
docker compose up -d --build
docker compose logs poppitch           # the generated passwords and API token are printed once
```

Send the demo song (a three-voice round of "Frère Jacques", in `fixtures/scores/`) with the
importer image, which bundles MuseScore:

```bash
docker run --rm --network host -v "$PWD/fixtures/scores:/scores:ro" \
  -e POPPITCH_URL=http://localhost:8080 -e POPPITCH_API_TOKEN=<token from the log> \
  ghcr.io/yoda-jm/poppitch-importer sync demo-frere-jacques.musicxml
```

Open <http://localhost:8080>, enter the admin password, add a name or two on the Admin page,
then log in with the group password, pick a name and open the song. The microphone works on
`localhost`; anywhere else it needs HTTPS (see below).

## Run it for your group

1. A small server or VPS with Docker and a domain name pointing to it.
2. `cp .env.example .env`, set `POPPITCH_PUBLIC_URL=https://your.domain` (and, if you want, your
   own passwords; otherwise they are generated on the first start).
3. `docker compose up -d`.
4. Put HTTPS in front of it: browsers only open the microphone on secure pages. With
   [Caddy](https://caddyserver.com/), the whole configuration is:

   ```
   your.domain {
       reverse_proxy localhost:8080
   }
   ```

5. Add your singers on the Admin page, then send your songs (next section).

The names and sent takes, the song packages and the configuration each have their own folder
(`/app/data`, `/app/songs`, `/app/config`). Details, backups, updates and e-mail settings:
[docs/self-hosting.md](docs/self-hosting.md).

## Send your songs

The importer runs where the scores are (the arranger's computer, or any machine with Docker):
it renders the audio once, then sends only what changed.

With Docker (nothing else to install):

```bash
docker run --rm -v "$PWD/scores:/scores:ro" -v "$PWD/packages:/packages" \
  -e POPPITCH_URL=https://your.domain -e POPPITCH_API_TOKEN=<token> \
  ghcr.io/yoda-jm/poppitch-importer sync
```

Or from a clone, with Node.js 24, MuseScore Studio 4, FluidSynth, a General MIDI sound font and
`lame` installed:

```bash
npm ci
cp .env.example .env    # POPPITCH_TRACKS_DIR (your scores), POPPITCH_URL, POPPITCH_API_TOKEN
npm run import -- --all
npm run upload
```

How to write scores that import well, part names, overrides and the package format:
[docs/adding-songs.md](docs/adding-songs.md).

## Develop

Requirements: Node.js 24 or later, npm 11 or later. The server has no dependencies (Node runs
its TypeScript directly); the importer needs MuseScore Studio 4 (`mscore`), FluidSynth, a
General MIDI sound font, `lame` and ffmpeg.

```bash
npm ci
npm run import -- fixtures/scores/demo-frere-jacques.musicxml
npm run dev            # http://localhost:5173: passwords "dev" / "admin", API token "dev"
npm test               # unit and integration tests (the importer tests need mscore)
npm run e2e            # browser tests with a fake microphone (Playwright, system Chrome)
npm run lint && npm run typecheck && npm run build
```

More in [docs/dev-setup.md](docs/dev-setup.md) (phones on the LAN, HTTPS certificates). The
design is written down in [`specs/`](specs/README.md): scope, architecture, package format, time
model, diagnostics, visual design, and one file per increment with what was verified.

## Repository layout

| Path | What |
|---|---|
| `apps/web` | The app (React, Vite; Web Audio, AudioWorklet, workers) |
| `apps/server` | The server: login, songs, take drop box, publishing API (Node, no dependencies) |
| `packages/core` | Pitch detection, onsets, timing, analysis (shared by the app and the tests) |
| `packages/schema` | Package format (zod schemas) |
| `tools/importer` | MuseScore/MusicXML → song packages; `upload`; the SSH deploy scripts |
| `fixtures/scores` | Synthetic scores for the tests, and the demo song |
| `docker/` | The importer image (MuseScore headless) |
| `deploy/` | The image used by the SSH deploy scripts ([docs/deployment.md](docs/deployment.md)) |
| `site/` | The project website (GitHub Pages) |

No scores, audio or personal data are committed: songs come from your own folder, through
`.env` or the importer image.

## Licence

PopPitch is free software under the [GNU Affero General Public License v3.0 or later](LICENSE).
If you run a modified version for others over a network, offer them its source.

The pitch detector (`packages/core/src/pitch/harmonic.ts`) is ported from
[Performous](https://github.com/performous/performous) and keeps its licence, GPL-2.0-or-later;
taken as GPL-3.0, it may be combined with AGPL-3.0 code (section 13 of both licences). Shipped to the browser:

- FluidSynth compiled to WebAssembly (LGPL-2.1-or-later), through js-synthesizer
  (BSD-3-Clause): renders slowed speeds from the MIDI. Unmodified npm builds; sources at
  <https://github.com/FluidSynth/fluidsynth> and <https://github.com/jet2jet/js-synthesizer>.
- Signalsmith Stretch (MIT): slows down a recorded take when it is replayed at another speed.
- The sound font served with the songs is a subset of the configured General MIDI sound font
  (FluidR3_GM, MIT, by default), made by the importer with spessasynth_core (Apache-2.0).
