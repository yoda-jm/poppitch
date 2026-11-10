# I05 — Mic and live pitch

**Status:** Draft · **Depends on:** I04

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
- Live trace drawn on the piano-roll:
  - raw points faded, smoothed line on top;
  - deviation shown by position against the target bar, plus a subtle colour;
  - never colour alone.
- Level meter with clipping and "too quiet" hints; a pitch-confidence dot.
- Always-visible "mic on" indicator and a stop button.
- Headset advice and the **own-guide rule**: in Check mode, "my part" is muted
  while the mic is on. If the user turns it back on, a warning says the
  measurement may pick up the guide.

## Out of scope

Recording and analysis (I06), latency compensation (I07): the live trace is
drawn at capture time minus a fixed estimate and labelled "approximate".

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
  the part range ± 7 semitones.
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

- **I05-S1 Detector choice.** Compare MPM (own implementation, or the
  `pitchy` library after checking maintenance and size) and YIN.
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
- **I05-K2** Headset mics on phones may apply their own processing. The
  input check (I07) must detect obvious cases (gated silence, heavy AGC).

## Validation log

_Empty._
