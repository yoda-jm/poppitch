# Adding songs

A song in PopPitch is a **package** made from a MuseScore score by the importer: the unrolled
timeline of every part (notes, lyrics, dynamics, tempo), MIDI files, and MP3 renders of each
part and of each part minus one, at full and slower speeds. The importer runs where the scores
are; the server only stores and serves the result.

```
scores/                          packages/ (POPPITCH_ARRANGEMENTS_DIR)
  My song.mscz      import  ->     index.json                 the catalogue
  Other song.mxl                   my-song/manifest.json      parts, measures, audio files
                                   my-song/timeline.json      the notes, per part
                                   my-song/audio/…  midi/…    renders
                                   soundfont/<hash>.sf2       for in-browser slow renders
                    upload  ->   the server's /app/songs
```

## 1. Write the score

Any MuseScore Studio 4 score works; these habits make the import clean:

- **One staff per part, one melodic line per staff, with lyrics.** A part with lyrics, or set
  to a voice instrument, is singable. Divisi written as chords are kept: both notes are valid
  targets, and the report says which line was sung.
- **Name the parts** the way singers know them (Soprano, Alto 1, Baritone…): the name is the
  label in the app. Two parts with the same name are numbered in staff order.
- **Instruments** (piano, guitar…) and drum kits are kept as accompaniment: they are heard but
  never a target.
- **Vocal and body percussion** become rhythm parts when the part's name says so ("Vocal
  Percussion", "VP", "Beatbox", "Percussion", "Body percussion", "Claps"…; not "Drumset"):
  practice judges the timing of each hit, not the pitch. Write them on a percussion staff with
  a MuseScore drum set; the names of its sounds ("B", "Pf", "ts"…) label the lanes in the app.
- **Repeats, voltas, D.S./D.C. al coda/fine** are unrolled. Keep the `.mscz`: MusicXML exports
  from MuseScore 4 drop the D.S./coda jumps, so the importer prefers `.mscz` when a song exists
  in several formats.
- Tempo marks, meter changes, fermatas, dynamics and hairpins are taken into account; they
  scroll with the notes.

## 2. Import

With Docker (MuseScore, FluidSynth and the encoders are in the image):

```bash
docker run --rm -v "$PWD/scores:/scores:ro" -v "$PWD/packages:/packages" \
  ghcr.io/yoda-jm/poppitch-importer import --all
```

From a clone (Node.js 24, MuseScore Studio 4 as `mscore`, FluidSynth, a General MIDI sound font,
`lame`, ffmpeg):

```bash
cp .env.example .env            # POPPITCH_TRACKS_DIR=/path/to/scores, and the binaries if needed
npm run import -- --all         # or: npm run import -- "My song.mscz"
```

| Option | What |
| --- | --- |
| `--all` | Every score of the folder, one file per song (`.mscz` over `.mxl` over `.musicxml`) |
| `--no-audio` | Timeline only (fast, to check a score) |
| `--keep-audio` | Keep the existing renders, rebuild the timeline (after an importer update) |
| `--allow-offset` | Accept a score whose MIDI and notation disagree on the start |
| `--index-only` | Rebuild `index.json` from the packages present |

A full import with slow renders takes one to two minutes per song. Each package gets an
`import-report.json` (never sent to the server): which parts are singable and why, warnings,
divisi, notes that could not be matched. A package with errors is not listed in `index.json`.

### Song settings in the app

An admin can do most of this from the **Admin** screen, under **Songs**, without touching a
file:

- **Group**: the versions of one song are listed together. By default the group is the title
  before " - " or "(" ("Golden - 6 voices" and "Golden-QTeam" go under "Golden"). Type another
  name, or tick "On its own".
- **Shown name** of each part, and whether it is **sung**. A new name, or a part taken out,
  shows at once. A part made singable needs its practice audio: it appears after the next
  import. When `POPPITCH_URL` and `POPPITCH_API_TOKEN` are set, the importer reads these
  settings from the server first (`--no-settings` to skip). A percussion part made singable is
  practised for its rhythm.

The settings live on the server (`<auth>/songs.json`), keyed by song and part id.

### Overrides

To rename a part, make an instrument singable (or the reverse), or change the title or the
identifier without touching the score, put a JSON file in `POPPITCH_OVERRIDES_DIR`
(`/scores/overrides` in the Docker image) named after the song (`my-song.json`):

```json
{
  "title": "My Song",
  "parts": {
    "3": { "label": "Bass", "singable": true }
  }
}
```

The keys of `parts` are the staff order in the score, from 0.

## 3. Send to the server

The server prints an API token on its first start (or set `POPPITCH_API_TOKEN` yourself). Then:

```bash
npm run upload                  # with POPPITCH_URL and POPPITCH_API_TOKEN in .env
# or
docker run --rm -v "$PWD/packages:/packages" \
  -e POPPITCH_URL=https://your.domain -e POPPITCH_API_TOKEN=<token> \
  ghcr.io/yoda-jm/poppitch-importer upload
```

Only files that changed are sent (compared by SHA-256), the songs first and `index.json` last,
so singers never see a song whose files are not all there. Songs deleted locally stay on the
server unless you add `--prune`. `--dry-run` shows what would be sent.

`sync` does both steps in the Docker image: `… poppitch-importer sync` imports every score and
uploads; `… sync "My song.mscz"` imports only that one (mount `/packages` to keep the renders
between runs, otherwise everything is rendered again).

## The publishing API

For other tools: every request carries `Authorization: Bearer <API token>`.

| Request | What |
| --- | --- |
| `GET /api/packages` | `{"files": {"<song>/<path>": {"size": n, "sha256": "…"}}}` |
| `PUT /api/packages/<song>/<path>` | Writes a file (body = the bytes) |
| `PUT /api/packages/index.json` | Replaces the catalogue (send it last) |
| `DELETE /api/packages/<song>` | Removes a song's folder (or one file with its path) |

The package format itself is described in [specs/02-package-format.md](../specs/02-package-format.md).
