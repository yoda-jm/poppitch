# I03 — Audio rendering

**Status:** In progress (implemented; S1 real-browser table and S2 pending) · **Depends on:** I02

## Goal

For every imported song, render `full`, `part-<id>` and `minus-<id>` audio
from the same MIDI as the timeline: sung parts as grand piano, perfectly
aligned with the notes.

## Scope

- MIDI rewriting (program changes, track selection), FluidSynth offline
  rendering, mixing, encoding, offset and sum checks.
- Choice of the delivery codec (spike S1).

## Out of scope

Other timbres (backlog), stereo mixes, in-browser synthesis.

## Pipeline

1. From the MuseScore MIDI, build one MIDI file per singable part (that
   part's track only) and one per "minus" (all other tracks, including
   non-singable ones). Sung parts get program `POPPITCH_VOICE_PROGRAM`.
   Percussion keeps channel 10.
2. Render each with `fluidsynth -n -i -F out.wav -r 44100` using
   `POPPITCH_SOUNDFONT` and a fixed gain. Render `full` the same way.
3. Downmix to mono. Apply **one** gain for the whole song (peak of `full`
   at −1 dBFS), identical for every file.
4. Encode (MP3 via `lame` by default; codec to be confirmed by S1). Before
   encoding, trim the median FluidSynth start latency from every file (same
   amount for all files of the song, so they stay aligned).
5. Checks (written to `import-report.json`):
   - decode each encoded file back with ffmpeg and find the first onset;
     it must be within ±5 ms of the earliest note of that file
     (`measuredStartOffsetMs` is recorded);
   - `part-X + minus-X − full` residual ≤ −40 dB relative to `full`;
   - duration covers the last note + 2 s release.

## Requirements

- **I03-R1** Rendering is deterministic for a given soundfont and FluidSynth
  version (versions recorded in the manifest).
- **I03-R2** Velocities and dynamics from the MIDI are kept (a piano that
  follows the score's dynamics).
- **I03-R3** Total package size is reported per song in `index.json`
  (`downloadBytes`).
- **I03-R4** The importer refuses to write a package whose offset check
  fails, unless `--allow-offset` is given; the failure stays in the report.

## Spikes

- **I03-S1 Codec and decode offset.** Candidates: MP3 (LAME, with gapless
  header), AAC (in MP4), Opus (in Ogg/WebM), FLAC.
  - Measure on Chrome Android, Safari iOS 17+, desktop Chrome, Firefox and
    Safari: the start offset after `decodeAudioData` (using the I04 sync page)
    and the size for 3 minutes of mono piano.
  - Pick the smallest codec whose offset is stable within ±2 ms on every
    target, or one that can be corrected by a per-codec constant.
  - Record the table here.
- **I03-S2 Soundfont.** Compare the system General MIDI soundfont with
  MuseScore's bundled `MS Basic` (sf3, if FluidSynth supports it here) and one
  freely licensed concert piano. Criteria:
  - clear pitch in the bass register;
  - short attack;
  - licence allows redistribution of rendered audio.

## Acceptance criteria

- **I03-A1** For Ref A, every file passes the offset and sum checks.
- **I03-A2** S1 decision table filled in, with measurements from at least
  one Android phone and one iPhone.
- **I03-A3** Listening check on Ref A: each `part-X` contains only that part;
  `minus-X` contains everything else.

## Tests

- Unit: MIDI rewriting (program, track filtering) on fixture MIDI.
- Integration: render a fixture, assert onsets match the timeline within
  ±5 ms.

## Risks and open questions

- **I03-K1** Piano notes decay; long held notes fade in the guide. This is
  acceptable for checking; a sustained timbre is in the backlog.
- **I03-K2** Memory on phones: 2 mono tracks × 3 min at 48 kHz in float32
  ≈ 70 MB. Acceptable; to be watched on long songs (some exceed 6 min).

## Validation log

| Date | Check | Result |
|---|---|---|
| 2026-11-10 | Prototype: Ref A bass rendered with FluidSynth from the MuseScore MIDI | **Invalid**: the prototype kept the wrong MIDI track (MuseScore stores the tempo map in the first instrument track, not in a conductor track). Superseded by the next rows. |
| 2026-11-11 | Ref A, importer render (FluidR3 GM piano, 44.1 kHz mono, LAME 96 kb/s) | FluidSynth starts each render ~3.3 ms after the MIDI note; the importer trims the median, leaving every file within ±0.71 ms of its first MIDI note. `part + minus − full` residual: −60 dB for all 4 parts. MP3 decoded back with ffmpeg: onset shift ≤ 0.02 ms. |
| 2026-11-11 | Encoder | This ffmpeg build has no MP3 encoder; MP3 is encoded with `lame` (`POPPITCH_LAME_BIN`), ffmpeg only decodes for checks. |
