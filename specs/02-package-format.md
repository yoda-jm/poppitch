# 02 — Package format

What the importer writes and the app reads. The Zod schemas in
`packages/schema` are the normative version of this document; this file
explains intent. Every field below is required unless marked optional.

## 1. Layout

```
out/arrangements/
  index.json                      # catalogue of all packages
  soundfont/<hash>.sf2            # presets used by the songs' MIDI files (renders in the app)
  <songId>/
    manifest.json                 # metadata, parts, measures, tempo, audio files
    timeline.json                 # notes per part (larger; loaded after the part is chosen)
    import-report.json            # warnings and checks from the importer (not used by the app)
    audio/
      full.<ext>                  # every part (listening)
      part-<partId>.<ext>         # this part alone (guide)
      minus-<partId>.<ext>        # everything except this part (accompaniment)
      slow75-*, slow50-*          # the same at 75 % and 50 % (I10)
    midi/
      part-<partId>.mid           # MIDI the part / minus files were rendered from (100 %)
      minus-<partId>.mid
```

The metronome and count-in are synthesized in the browser from the beat grid;
they are not rendered files.

## 2. Versioning

- `schemaVersion`: integer, bumped on any breaking change. The app refuses a
  package with a newer major version and shows a clear message; it migrates
  older versions in code when possible.
- `contentHash`: hash of the generated content. The app appends it to audio
  and JSON URLs (`?v=`) so caches can be long-lived.

## 3. `index.json`

```jsonc
{
  "schemaVersion": 1,
  "generatedAt": "2026-11-11T10:00:00Z",
  "songs": [
    {
      "id": "song-slug",
      "title": "Display title",
      "durationSeconds": 181.3,
      "parts": [{ "id": "soprano", "label": "Soprano" }],
      "contentHash": "sha256:…",
      "downloadBytes": 12345678      // sum of manifest, timeline and audio files
    }
  ]
}
```

## 4. `manifest.json`

```jsonc
{
  "schemaVersion": 1,
  "id": "song-slug",
  "title": "Display title",
  "contentHash": "sha256:…",
  "source": {
    "sha256": "…",                    // hash of the source score file (no path, no name)
    "musescoreVersion": "4.7.4",
    "importerVersion": "0.1.0"
  },
  "tuningA4Hz": 440,
  "durationSeconds": 181.3,           // end of the last sounding note + release tail
  "key": { "fifths": 2, "mode": "major" },
  "tempoMap": [ { "seconds": 0, "bpm": 83, "beatUnit": "quarter" } ],
  "measures": [                       // one entry per measure OCCURRENCE, in playback order
    {
      "occ": 0,                       // occurrence index, 0-based, playback order
      "index": 0,                     // measure index in the score, 0-based
      "number": "1",                  // displayed measure number (string: may be "12a" or empty for pickups)
      "pass": 1,                      // 1st, 2nd... time this measure is played
      "startSeconds": 0,
      "endSeconds": 2.892,
      "timeSignature": [4, 4],
      "rehearsalMark": null           // optional: "A", "Chorus"...
    }
  ],
  "beats": [                          // beat grid, playback order
    { "seconds": 0, "occ": 0, "beat": 1, "downbeat": true }
  ],
  "parts": [
    {
      "id": "bass",
      "label": "Bass",                // display label (after deduplication / overrides)
      "sourceName": "Bass",           // name in the score, for traceability
      "order": 3,                     // staff order in the score
      "singable": true,               // false for percussion/instruments: rendered but never a target
      "range": { "minMidi": 40, "maxMidi": 59 },
      "hasLyrics": true,
      "hasDivisi": true,
      "audio": {
        "part": "audio/part-bass.mp3",
        "minus": "audio/minus-bass.mp3",
        "slow": [{ "rate": 0.75, "part": "…", "minus": "…" }],   // optional (I10)
        "midi": { "part": "midi/part-bass.mid", "minus": "midi/minus-bass.mid" } // optional
      }
    }
  ],
  "audio": {
    "full": "audio/full.mp3",
    "codec": "mp3",
    "sampleRate": 44100,
    "channels": 1,
    "renderer": { "engine": "fluidsynth", "soundfont": "FluidR3_GM", "voiceProgram": 0 },
    // optional: how the files were made from the MIDI, so the app renders other speeds
    // identically (FluidSynth, reverb/chorus off): samples × gain, first trimSamples dropped
    "synth": { "sampleRate": 44100, "synthGain": 0.5, "gain": 4.6, "trimSamples": 147 },
    "measuredStartOffsetMs": 0.0      // first onset in the encoded file vs timeline, measured by the importer
  }
}
```

## 5. `timeline.json`

```jsonc
{
  "schemaVersion": 1,
  "parts": {
    "bass": {
      "notes": [
        {
          "id": "bass-o12-3",          // part, occurrence, index within occurrence: stable across re-imports of the same score
          "startSeconds": 34.70,
          "endSeconds": 35.42,
          "pitches": [43, 50],         // ascending; length > 1 means divisi
          "occ": 12,
          "measureNumber": "13",
          "beatPosition": 2.5,         // in beats from the start of the measure, 1-based
          "tiedFromPrevious": false,   // ties are merged: one note per sounding event
          "lyric": { "text": "lu", "syllabic": "begin", "verse": 1, "melisma": false },  // optional
          "flags": ["glissandoIn"]     // optional: glissandoIn, glissandoOut, grace, fermata, staccato, breathAfter
        }
      ],
      "phrases": [
        { "id": "bass-p3", "startSeconds": 30.1, "endSeconds": 41.2, "noteIds": ["bass-o10-0", "…"] }
      ],
      "marks": [                       // optional (absent in packages imported before 2026-11-11)
        { "kind": "dynamic", "startSeconds": 0.0, "endSeconds": null, "text": "mp" },
        { "kind": "crescendo", "startSeconds": 30.1, "endSeconds": 32.9, "text": "" },
        { "kind": "tempo", "startSeconds": 0.0, "endSeconds": null, "text": "♩=83" }
      ]
    }
  }
}
```

### Rules

- **Times** are performance time in seconds (see 03), from the MIDI exported
  by MuseScore. They are the same times the audio was rendered from.
- **One note per sounding event.** Tied notes are merged. A chord on the
  staff becomes one note with several `pitches`.
- **Lyrics** for an occurrence with `pass = k` use verse `k` if it exists,
  otherwise verse 1.
- **Grace notes** are kept with flag `grace` and are never scored on their own.
- **Phrases** split a part at rests of at least one beat, at breath marks,
  and at the end of a rehearsal section.
- **Non-singable parts** (`singable: false`) have no entry in `timeline.json`.
- **Marks** are the part's performance directions on the unrolled timeline:
  `dynamic` (p, mf…), `crescendo` / `diminuendo` hairpins (with
  `endSeconds`), `tempo` (metronome marks and tempo words such as "rit.") and
  other `text`. A part with no dynamics of its own takes those of the first
  part that has some; tempo marks of every part are shared. Jump texts
  (D.S., To Coda…) are dropped since the score is unrolled.

## 6. Audio files

- Rendered from the same MIDI as the timeline; sung parts with the configured
  piano program; non-singable parts with their own General MIDI program
  (drum kit for percussion).
- `part-X` + `minus-X` must sum to `full` (same gain, no per-file
  normalization). One common gain is applied to the whole song.
- Mono by default (memory on phones; see 01 §8).
- Codec chosen by spike I03-S1. The decision and the measured start offset per
  browser are recorded in I03.

## 7. Overrides (input, not output)

Optional file `POPPITCH_OVERRIDES_DIR/<songId>.json`, never committed:

```jsonc
{
  "id": "custom-slug",                         // optional
  "title": "Custom title",                     // optional
  "parts": {
    "3": { "label": "Bass", "singable": true } // key = staff order in the score
  }
}
```

## Renders in the app (2026-11-12)

`index.json` may carry `"soundfont": { "path": "soundfont/<hash>.sf2", "bytes": n }`: the
configured sound font reduced to the presets that the published MIDI files use (whole presets,
rebuilt with the index; older versions removed). With it, a part's `midi` files and the
manifest's `audio.synth`, the app renders any speed with the same synth (FluidSynth compiled to
WebAssembly) and gets the published files' sound, level and alignment (checked: same onset to
the sample, residual −36 dB vs the 75 % MP3, i.e. codec noise).
