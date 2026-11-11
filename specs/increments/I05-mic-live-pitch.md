# I05 — Mic and live pitch

**Status:** In progress (implemented, real-device checks pending) · **Depends on:** I04

## Goal

While the song plays, the singer sees a live trace of their pitch over the
target notes, with a level meter and a confidence indicator.

## Scope

- Mic permission flow: an explanation screen, then a button that triggers
  `getUserMedia`. Clear messages for denied, revoked, no device and insecure
  context.
- Input device list (after permission), selection remembered, `devicechange`
  handling.
- Constraints `{ echoCancellation: false, noiseSuppression: false,
  autoGainControl: false }`; read back `getSettings()` and show which were
  honoured.
- AudioWorklet capture → pitch Worker (01 §4). Live parameters from 04 §1.
- Live voice "wave" and note-bar lighting on the highway, as in
  [05 — Visual design](../05-visual-design.md) §2–3: thickness from level,
  fading with confidence, broken on unvoiced frames, sharp/flat cue that is
  not colour alone.
- Level meter with clipping and "too quiet" hints; a pitch-confidence dot.
- Always-visible "mic on" indicator and a stop button.
- Headset advice and the **own-guide rule**: in Check mode, "my part" is muted
  while the mic is on. If the user turns it back on, a warning says the
  measurement may pick up the guide.

## Out of scope

Recording and detailed analysis (I06), the calibration wizard (I07).

## Live feedback is the core experience

Seeing what you sing, live and in sync with the scrolling notes you have to
sing, is what lets singers correct themselves *while* singing. So:

- The wave is drawn at its **latency-compensated** performance time
  `p_voice` (03 §3), so a note sung exactly in time lines up with its bar.
- `L_total` comes from the calibration profile when one exists (I07).
  Before that, it is estimated from browser hints (`outputLatency`,
  `baseLatency`, track `latency`), and a small "timing not calibrated" badge
  is shown.
- Display latency (sound → pixels) is kept low (I05-R4). The trace tip is
  drawn at the playhead minus that display latency, never extrapolated.
- Live cues are immediate: the note bar lights while in tolerance, the
  sharp/flat arrow at the tip, and the cents readout (optional).

## Requirements

- **I05-R1** Pitch detection sits behind an interface in `packages/core`:

  ```ts
  interface PitchDetector {
    readonly name: string;
    configure(opts: { sampleRate: number; minHz: number; maxHz: number; windowSize: number }): void;
    detect(frame: Float32Array): { f0Hz: number | null; confidence: number };
  }
  ```

  At least two implementations exist (see S1). The search range is limited to
  the part range ± 13 semitones (so octave errors stay detectable).
- **I05-R2** Mic is requested only after an explicit action. The mic stops
  when leaving the practice screen or pressing stop. Nothing records in the
  background.
- **I05-R3** A device whose label suggests Bluetooth triggers a warning
  (latency and quality).
- **I05-R4** Sound-to-trace latency is measured and shown in the diagnostics
  page; budget in 01 §8.
- **I05-R5** No audio glitch in playback while the mic and pitch worker run
  on a mid-range phone for a full song.

## Spikes

- **I05-S1 Detector choice.** Compare three candidates:
  1. **Harmonic grouping (Performous-style)**, the preferred candidate
     because it finds the true fundamental reliably:
     - Hamming-windowed FFT (1024 points at 44.1/48 kHz, hop ~200 samples);
     - per-bin frequency refined from the phase difference between hops
       (phase vocoder), so resolution is far finer than the bin width;
     - local-maximum peak picking above a level floor;
     - for each strong peak, the divisor (harmonic number) that best explains
       the other peaks as harmonics of one fundamental, with a bonus when the
       fundamental itself is present;
     - tones tracked across frames (age, level smoothing, continuity bonus);
     - only tones older than 2 frames are reported.

     Our version restricts the search to the part range (I05-R1) and maps the
     tone level and harmonic score to `confidence`. **Licence:** the project
     is GPL-2.0-or-later (D13), so the analyzer is ported to TypeScript from
     Performous (`game/analyzer.cc`), with attribution in the file header.
  2. **MPM** (McLeod), own implementation or the `pitchy` library after
     checking maintenance and size.
  3. **YIN**.

  The detectors can also be combined, e.g. harmonic grouping for the octave
  decision and MPM/YIN for fine pitch.
  - Data: the synthetic fixtures from I06 (pure, harmonic-rich, noisy,
    vibrato, low bass E2–A2) and a few real sung notes recorded with
    permission (kept local).
  - Criteria: median absolute error in cents, octave error rate,
    voiced/unvoiced accuracy, CPU time per frame on a phone.
  - Record the results here.

## Acceptance criteria

- **I05-A1** E2E with Chrome's fake mic playing a generated WAV (sines at
  E2, A3, A4 and a 2-semitone glide): the trace is within ±10 cents on steady
  tones, and no octave error is shown.
- **I05-A2** On a real phone with a wired headset, a bass singer sees a
  stable trace on E2–A2 notes.
- **I05-A3** Permission denied, then granted from browser settings: the app
  recovers without reload.
- **I05-A4** Settings read-back is visible (e.g. "noise suppression: forced
  on by the browser").

## Tests

- Unit: detectors on generated signals (core), range limiting, voicing gate.
- E2E: fake mic flow; permission-denied flow.

## Risks and open questions

- **I05-K1** iOS ignores some processing flags and may change routing when
  recording. Test early on an iPhone with wired and USB-C headsets.
- ~~**I05-Q1** Project licence?~~ Resolved by D13 (GPL-2.0-or-later).
- **I05-K2** Headset mics on phones may apply their own processing. The
  input check (I07) must detect obvious cases (gated silence, heavy AGC).

## Validation log

| Date | Check | Result |
|---|---|---|
| 2026-11-11 | I05-S1 | Harmonic-grouping detector (Performous port) and YIN both within ±5 cents on synthetic E2–E5, no octave error, silence rejected (24 tests). Harmonic detector chosen for live and offline use (much cheaper than YIN). |
| 2026-11-11 | E2E fake mic | Live trace shown, mic indicator, stop. |
| 2026-11-11 | I05-A2/A3/A4 | **Not verified yet** on real devices. |
