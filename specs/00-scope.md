# 00 — Scope

## 1. Vision

A choir singer has learned their part. They want to **check** that they sing
it in tune and in time, at home, with a phone or a computer and a headset.
They pick the song and their part, hear the other parts in their headphones,
sing, and get precise feedback on every note:

- the attack: from below, from above, direct, and by how much;
- how long it took to settle on the note;
- sustain intonation (median, stability, drift);
- placement: early or late entries, tendency to rush or drag;
- missed notes, neighbouring notes, octave errors.

It is a supportive self-assessment tool, not a points game. It shows what it
measures, with what confidence, and says "can't tell" when the signal does not
support a conclusion.

## 2. Users and context of use

- **Singers** of an a cappella vocal ensemble. Mixed levels, not necessarily
  score readers. Main use: checking songs they have already learned.
- **Target hardware:**
  - phone (Android, iPhone) + wired headset (jack or USB-C);
  - computer + headset (USB or jack).

  Bluetooth headsets are tolerated but discouraged: high, variable latency
  and "phone call" quality while the Bluetooth mic is active.
- **Arranger / organizer:** prepares songs in MuseScore on their machine,
  runs the import, publishes to the private server.
- **Repertoire:** MuseScore arrangements with 3 to 8 parts, nearly always one
  staff per part, one melodic line per staff, with lyrics. Cases to handle:
  - divisi chords;
  - duplicated or non-standard part names;
  - parts declared with a non-vocal instrument;
  - body percussion;
  - repeats, voltas, D.S./coda;
  - tempo and meter changes, fermatas, glissandos.

## 3. Main journey

1. Open the app. First time: short intro (headphones, mic, privacy), then
   guided calibration.
2. Pick a song from the library (already on the server), then a part
   (remembered for next time).
3. **Listen** (own part audible, to refresh the line) or **Check** (own part
   muted, other parts audible).
4. Choose the whole song or a measure range. Count-in. Sing. Meanwhile:
   target notes, lyrics and a live trace of the voice.
5. At the end: report per phrase and per note, with replay of a passage (voice
   + accompaniment) and looping over a chosen region.
6. Try again, compare with the previous take.

## 4. Decisions

Decisions taken on 2026-11-11 unless noted otherwise.

| # | Decision | Rationale |
|---|---|---|
| D1 | **Standalone first.** Integration with the existing hosting platform later. The build stays a static site that can be dropped in as-is. | Move forward without depending on infra; keep the door open. |
| D2 | **The `.mscz` is the single source.** The MuseScore CLI produces the MIDI (timing as played), the MPOS (measure order and times, repeats unrolled) and the MusicXML (lyrics, measure numbers, structure). | Sync is guaranteed by construction instead of assumed. Verified on 3 songs on 2026-11-10. |
| D3 | **Audio rendered by the importer from that same MIDI**, every sung part as grand piano (FluidSynth + soundfont). Other timbres ("winds") later. | Exact note ↔ audio sync; a clear timbre for hearing pitch; variants are trivial to add. |
| D4 | **Divisi: both notes are valid targets.** Intonation is measured against the nearest one, and the report states which line was sung (upper or lower). | Which line to sing depends on the section and the moment. |
| D5 | **No time-stretching of the accompaniment.** Slowed speeds are rendered from the MIDI with scaled tempos: 75 % and 50 % by the importer (I10, 2026-11-11), any other speed from 50 to 100 % (steps of 5 %) in the browser with the same synth (FluidSynth in WebAssembly) and sound font (2026-11-12). Only the singer's own recorded voice is time-stretched, when replayed at another speed than sung (Signalsmith Stretch). | Exact pitch and the same natural piano at every speed; a WSOLA stretch tried first had clear artefacts on polyphonic piano (listening test of 6 techniques, 2026-11-12). |
| D6 | **Private server** hosting every song already generated. A download wait before practising a song is acceptable. Optimize later if needed. | Simplicity; no import in the browser. |
| D7 | **All audio processing in the browser.** No voice or pitch trace leaves the device on its own. No analytics, no accounts. Exception (2026-11-11): a singer may send chosen takes to the organiser with an explicit button (write-only drop box on the same server, same login), to improve the analysis. | Privacy by default; real takes are needed to tune detection. |
| D8 | **Local git repo with no scores, audio or identifying info.** Paths and access in `.env`; sources in `tracks/`, outputs in `out/`, both ignored. Committed tests use synthetic scores and code-generated signals. | Copyright and privacy. |
| D9 | **UI in French first**, every string externalized (ready for English). Documentation and code in English. | French-speaking audience; English for the project itself. |
| D10 | **"PopPitch" is a working name**, configurable (name, title, colours, icon) without touching code or data formats. | The name is not final. |
| D12 | **Practice view is a horizontal scrolling note highway** inspired by karaoke games (Performous), with tasteful animation (05). Pitch detection favours a harmonic-grouping method that finds the true fundamental (I05-S1). | Requested on 2026-11-11: engaging to use, reliable root detection. |
| D13 | **Licence: AGPL-3.0-or-later** (GPL-2.0-or-later until 2026-12-18). Code may be ported from Performous (GPLv2+) with attribution; ported files keep their GPL-2.0-or-later notice. | Decided by the owner on 2026-11-11; allows reusing a proven pitch analyzer. AGPL from the public release, like the sibling recording app, because PopPitch is a network service. |
| D14 | **Audio/visual sync is calibrated too** (I07): what is drawn on screen must line up with what is heard. | Live feedback (D12) is only useful if the highway matches the sound. |
| D11 | **First validation song: Ref A** (SATB, 4 parts, ~3 min, 83 bpm, 4/4, no repeats, bass divisi). Ref B (repeat + volta) and Ref C (D.S. al coda) validate unrolling. Files named in `.env`. | A simple real case first, then structure. |

## 5. Deliberate deviations from the original brief

| Original brief | Here | Why |
|---|---|---|
| MusicXML + arbitrary MP3, manual alignment editor | `.mscz` → MIDI + MPOS + MusicXML, audio rendered from the MIDI | Sync by construction (D2, D3). Alignment editor moves to the backlog. |
| Hosting-platform discovery and integration first | Deferred | D1 |
| Slow-down with pitch preservation | Fixed speeds rendered by the importer (I10), no time-stretching | D5 |
| Acoustic chirp + cross-correlation calibration | Kept (I07): device round trip measured by holding an earpiece to the mic, plus a click-sync exercise for the singer's own offset and a by-ear adjustment | Separates device latency from human timing, which the original brief asked for. |
| Library / Practice / Review / Progress / Settings | Songs · Practice (listen, check and report) · My takes · Settings | Long-term progress deferred; the report follows the take on the same screen. |
| Multi-take overlays, trends | Two-take comparison (I08) | Enough for v1. |

## 6. v1 scope

Increments I01 to I09 (see [the index](README.md)). At the end of v1, a
singer with a wired headset on their phone can:

1. open the app on the private server;
2. pick a song and their part;
3. calibrate;
4. sing all or part of the song with the other parts;
5. read a trustworthy per-note report (pitch and timing), uncertainty shown;
6. replay, retry, compare two takes, delete their data.

## 7. Backlog (beyond v1)

- Alternative guide timbres ("winds", synthetic voices).
- **A cappella mode**: sing with no accompaniment, only the starting pitch and
  count-in. It would need relative intonation (global drift tolerated) and
  free-tempo following (flexible alignment).
- Arbitrary speeds (time-stretching).
- Real score display (SVG pages exported by MuseScore + a cursor synced via
  `.spos`).
- Alignment editor for real recordings (demos, concerts).
- Long-term progress, per-phrase statistics over time.
- Offline mode (PWA), with explicit consent for any stored audio.
- English UI.
- Integration with the existing hosting platform (auth, publishing).
- In-browser import for the organizer.

## 8. Cross-cutting principles

1. **Honest measurement.** Every displayed value has a resolution (window,
   analysis hop) and a confidence. Below a confidence or coverage threshold
   the app shows "uncertain", never a verdict.
2. **Measurement ≠ advice.** Measured values and interpretations are shown
   separately. Thresholds are defaults, not pedagogical truths.
3. **Supportive wording.** Descriptive phrasing ("attack ~45 cents below,
   settled after ~170 ms"), never "wrong" or "bad". Expression (vibrato,
   glissando, portamento) is described, not penalized.
4. **Local first.** Takes stay on the device; export and deletion are always
   available.
5. **Mobile first.** Every screen is designed for a phone in portrait; the
   computer is a bigger screen, not a different app.
6. **Accessibility.** Sufficient contrast, information never carried by colour
   alone, keyboard navigation, `prefers-reduced-motion` respected.

## 9. Glossary

| Term | Meaning |
|---|---|
| Arrangement / song | A source score (`.mscz`) and everything generated from it. |
| Package | Folder generated by the importer for one song: manifest, timeline, audio. |
| Part | One line to sing (Soprano, Tenor 2...). Maps to one MuseScore staff. |
| Divisi | When a part splits into simultaneous notes (a chord on one staff). |
| Measure occurrence | A measure as played. With repeats, one measure has several occurrences. |
| Performance time | Seconds since the start of the song as played (repeats unrolled). The single reference for notes, audio and analysis. |
| Take | One recording of the voice over a played range, with its analysis. |
| Phrase | A run of notes of one part delimited by rests or breath marks. |
| Attack | Voiced start of a note and its initial pitch. |
| Convergence | Time from the attack until the pitch durably enters the tolerance band around the target. |
| Sustain | Stable portion of a note, excluding attack and release transitions. |
| Cent | 1/100 of a semitone. `cents = 1200 · log2(f / f_target)`. |
| Voiced frame | Analysis frame where a reliable pitch is detected (sung vowel). |
| Confidence | 0–1 index of how reliable a pitch estimate is. |
| Coverage | Share of a note's duration covered by reliable voiced frames. |
