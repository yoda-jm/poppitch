# I10 — Slow practice and working on weak passages

**Status:** In progress (implemented, real-device checks pending) · **Depends on:** I03, I06

## Goal

Learn a part slowly, then bring it back to tempo, and turn the report into
an action on the weakest passages.

## Scope

- **Slowed renders**: for each singable part the importer renders `part` and
  `minus` at 75 % and 50 % from the same MIDI with every tempo scaled
  (`slow75-*.mp3`, `slow50-*.mp3`, listed in `parts[].audio.slow`). No
  time-stretching at these speeds: pitch is exact and the piano sounds
  natural. Full mix is not slowed.
- **Free speed** (added 2026-11-12): 50–100 % by steps of 5 % when the package has
  MIDI (`parts[].audio.midi`, `audio.synth`, index sound font). A speed without a
  published file is rendered in the browser from the part and minus MIDI with
  FluidSynth compiled to WebAssembly (js-synthesizer, classic worker
  `public/synth-worker.js`, sound font loaded once per session), tempo multiplier =
  rate, then the importer's gain and trim: identical to a published render. A first
  WSOLA time-stretch was dropped for its artefacts (see D5). Packages without MIDI
  offer only their published speeds.
- **Replay my take at another speed**: the report offers a replay speed. The
  accompaniment plays at that speed (published or rendered); the recorded voice is
  time-stretched live, pitch kept, by Signalsmith Stretch (MIT, WASM AudioWorklet),
  rate = replay speed / sung speed, scheduled on the player's start.
- **Time model**: a segment carries a `rate`; audio time = performance time /
  rate. The highway scrolls in performance time, so notes keep their
  positions; the analysis works in the singer's real time and maps results
  back to the score timeline (convergence and onset tolerances are in real
  milliseconds).
- **Speed control**: − / value / + in the transport (value resets to 100 %;
  keys − and +), slider and presets in the side panel. Slowed tracks are
  downloaded or computed on first use, with status shown.
- **Progressive loop**: when looping, each pass speeds up: the chosen speed,
  halfway to 100 % (rounded to 5 %, when at least 10 % from both ends), then
  100 % and stays there. At most two slowed track sets are held in memory.
- **"À travailler en priorité"** in the report: the 2–3 weakest phrases, each
  with a button that loops it, starting slow when most notes are off.
- **Replay my whole take in the mix**: the recorded voice with the other
  parts, at the speed the take was sung; voice level in the mix panel.

## Requirements

- **I10-R1** Slowed renders pass the same onset check as normal ones
  (render onset within 5 ms of `MIDI time / rate`).
- **I10-R3** Tracks rendered in the app match the published render at the same
  speed (onset to the sample, level within 1 %).
- **I10-R2** A take at a slowed speed is analysed with the same thresholds in
  real time; its report states the speed.

## Acceptance criteria

- **I10-A1** On the drone fixture, a Check at 75 % with an in-tune voice is
  reported in tune (E2E `slow.spec.ts`); same at 60 % (rendered in the app).
- **I10-A3** A take sung at 100 % replays at 60 % without error, voice stretched
  (E2E `replay.spec.ts`).
- **I10-A2** On Ref A at 50 %, the bass part and its notes stay in sync by
  ear and on the highway (real device).

## Risks

- **I10-K1** Storage: slowed renders roughly triple the audio size per song.
  They are only downloaded when a slowed speed is chosen.
- **I10-K2** Render cost in the app: about 1.3 s per track for a 4-minute song at
  75 % (WASM, 2011 desktop), 5.8 s for part + minus at 85 % in the dev build
  including the 7.8 MB sound font download; to measure on phones. Memory of a
  decoded slowed set is 1/rate times the normal one.
- **I10-K3** CSP: WebAssembly needs `'wasm-unsafe-eval'` and the Signalsmith
  worklet is loaded from a `blob:` URL (`script-src 'self' 'wasm-unsafe-eval' blob:`).

## Validation log

| Date | Check | Result |
|---|---|---|
| 2026-11-11 | Importer | Slowed renders' onsets aligned with `MIDI time / rate` on a real song; durations scale as expected. |
| 2026-11-11 | E2E | I10-A1 passes; existing E2E suite still green. The in-tune check is load-sensitive (71 % once while a full re-import saturated the CPU; 2/2 green when re-run). |
| 2026-11-11 | I10-A2 | **Not verified yet**: real device. |
| 2026-11-12 | Free speed (WSOLA) | Replaced: audible artefacts (user listening); comparison of 6 techniques e-mailed. |
| 2026-11-12 | Free speed (MIDI in app) | WASM render of Lumière soprano at 75 % vs published MP3: same onset, level ratio 0.994–1.006, residual −36 dB. E2E at 60 % and replay at 60 % pass. Signalsmith offline check: 440 Hz kept, timing exact. **Not verified yet**: phones (render time), listening to the stretched voice on a real take. |
