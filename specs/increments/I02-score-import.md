# I02 — Score import

**Status:** Done (all acceptance criteria verified) · **Depends on:** I01, 02, 03

## Goal

`npm run import -- <file>` (or `--all`) turns a MuseScore score into a
validated `manifest.json` + `timeline.json` (package format 02, without
audio), with a readable report of warnings.

## Scope

- Input: `.mscz` (main), `.mxl`/`.musicxml` (MuseScore imports them too),
  from `POPPITCH_TRACKS_DIR`. Only these extensions are read.
- Headless MuseScore exports, the timeline build, part detection, overrides,
  validation, the import report.
- Synthetic fixtures covering the notation features of the repertoire.

## Out of scope

Audio rendering (I03). Real score display. In-browser import.

## Pipeline

1. Copy the source to a temporary directory. The source folder is never
   written to.
2. Run `mscore -o x.musicxml`, `-o x.mid`, `-o x.mpos` with
   `QT_QPA_PLATFORM=offscreen` and a timeout.
3. **Measure order and times** from `.mpos`. Its events list measure indices
   in playback order with millisecond positions, which gives MuseScore's own
   unrolling of repeats, voltas and jumps. Verified on 2026-11-10:
   - Ref B → `0…21, 4…20, 22, 23` (41 occurrences);
   - Ref C → `0…26, 2…15, 27, 28` (43 occurrences).
4. **Tempo map and note times** from the MIDI. There is one track per staff,
   in staff order; track names may repeat, so tracks are mapped to parts by
   order.
5. **Notated content** from MusicXML, per measure: pitches, ties, chords,
   lyrics (verse numbers, syllabic, extend), grace notes, glissando/slide,
   fermata, breath marks, rehearsal marks, time and key signatures, displayed
   measure numbers.
6. **Match MusicXML notes to MIDI notes** per part and per measure
   occurrence:
   - expand the measure's notes (ties merged, chords grouped);
   - take the MIDI note-ons of that track inside the occurrence's time span;
   - align the two by onset order and pitch multiset.

   Timing always comes from MIDI. Anything unmatched goes to the report.
7. **Lyrics per pass**: verse `pass` if present, else verse 1; report
   measures where a note has several verses and the repeats never reach one
   (a lone verse-2 line, or a blank line, is not a lost verse).
8. **Parts**:
   - **Singable:** pitched and (has lyrics, or has a voice instrument).
   - **Not singable:** percussion (unpitched staff, drum channel) and
     instrument parts without lyrics. They are still kept for rendering.
   - **Labels:** duplicate names get suffixes in staff order ("Soprano 1",
     "Soprano 2"...), with a warning.
   - **Overrides:** applied last (02 §7).
9. **Phrases, beats, range, flags** as defined in 02.
10. **Validate** with the Zod schema; write the files atomically; append the
    song to `index.json`.

## Requirements

- **I02-R1** Deterministic: importing the same file twice yields identical
  output (apart from `generatedAt`).
- **I02-R2** The `.mpos` measure start times and the MIDI-derived times agree
  within 2 ms for every occurrence; otherwise the import fails with a clear
  message.
- **I02-R3** Every MIDI note of a singable part is matched to a notated note
  (or reported). A song with any unmatched note in a singable part imports
  with status `warning`; > 2% unmatched → `error`.
- **I02-R4** Note IDs are stable across re-imports of an unchanged score.
- **I02-R5** No absolute path, file name or person name appears in the
  output files. Titles come from score metadata or the override, falling back
  to a cleaned file name; the report states which source was used.
- **I02-R6** The import report lists, per song: parts with their decision
  (singable or not, and why), divisi locations, unsupported notation,
  unmatched notes, and verse/pass mismatches.
- **I02-R7** `--all` continues past a failing song and prints a summary
  table.

## Synthetic fixtures (committed, `fixtures/scores/`)

Hand-written MusicXML, each small (≤ 8 measures), with expected outputs in
`fixtures/expected/`:

| Fixture | Feature |
|---|---|
| `basic-satb` | 4 parts, lyrics, ties, rests |
| `repeat-volta` | Repeat with 1st/2nd endings, 2 verses of lyrics |
| `ds-al-coda` | Segno, D.S. al coda, coda |
| `tempo-meter` | Tempo change mid-piece, 4/4 → 3/4 → 6/8 |
| `fermata` | Fermata (MIDI timing must reflect MuseScore's playback) |
| `tuplets-grace` | Triplets, grace notes |
| `pickup` | Anacrusis measure |
| `divisi` | Chords on one staff, both voices on one staff |
| `naming` | Duplicate part names, a voice on a piano instrument, a percussion staff |
| `gliss` | Glissando between two notes |

## Acceptance criteria

- **I02-A1** All fixtures import and match their expected output.
- **I02-A2** Ref A (local test, skipped without `.env`):
  - 4 singable parts;
  - note events Soprano 375, Alto 354, Tenor 378, Bass 261;
  - bass divisi events located in measures 1–10, 47–54 and 59–62;
  - 62 occurrences of ~2.892 s each (83 bpm, 4/4);
  - single verse;
  - no unmatched note.
- **I02-A3** Ref B and Ref C measure orders as in step 3.
- **I02-A4** `--all` over the whole local repertoire completes. The summary
  is kept in the validation log (counts only, no titles).

## Tests

- Unit: MusicXML parsing helpers, measure expansion, matching, lyrics per
  pass, part classification.
- Integration: the full pipeline on fixtures (needs `mscore`; skipped with a
  clear message if absent).

## Risks and open questions

- **I02-K1** MuseScore 4 exports MIDI with a different renderer from its own
  audio playback. This is irrelevant here: audio is rendered from the MIDI
  (I03), so the MIDI is the truth.
- **I02-K2** The `.mpos` format is undocumented. Mitigation: R2 cross-check
  against MIDI, plus fixtures.
- **I02-K3** Swing, articulations and playback tweaks in a score change the
  MIDI timing. That is the intended behaviour (targets follow what is
  heard), but it is surfaced in the report.
- **I02-K5** MuseScore 4.7 does not restore D.S./D.C./coda jumps when it
  imports MusicXML (verified 2026-11-11, even on its own export). Jumps are
  unrolled only from `.mscz`; the importer warns when a MusicXML source
  contains jumps that were not unrolled.
- **I02-K4** Headless `mscore` can be slow (seconds per export). Acceptable
  offline; exports for one song run in parallel.

## Validation log

| Date | Check | Result |
|---|---|---|
| 2026-11-11 | I02-A1: 10 synthetic fixtures (`fixtures/scores`, generated by `fixtures/generate.ts`) | 12 importer tests pass. The D.S. fixture documents K5 instead of an unrolled order. |
| 2026-11-11 | I02-A2: Ref A | 4 singable parts; 375/354/378/261 note events; bass divisi in 1–10, 47–54, 59–62; 62 occurrences; MPOS vs MIDI ≤ 0.54 ms; 0 unmatched notes. |
| 2026-11-11 | I02-A3: Ref B, Ref C | Measure orders exactly as specified. |
| 2026-11-11 | I02-A4: `--all` on the local repertoire (80 score files, with audio) | 80 processed, 0 errors; 78 packages (2 MusicXML files skipped because the same score exists as .mscz). Warnings: duplicate part names numbered, ≤ 2 ornament notes unmatched in a few songs, extra lyric verses, title collisions resolved from file names. ~1.3 GB of packages, ~45 min on the dev machine. |
| 2026-11-11 | Fixes from A4 | MuseScore's French default title "Partition sans titre" treated as untitled; scores sharing a title get distinct ids (`fileKey`). |
