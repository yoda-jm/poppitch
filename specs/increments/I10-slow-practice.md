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
- **Free speed** (added 2026-11-12): 50–100 % by steps of 5 %. A speed without
  a render is time-stretched in a worker from the closest render (log
  distance; 100 % for packages without `slow`), pitch kept (WSOLA,
  `packages/core/src/stretch.ts`): 30 ms frames, 8 ms search tolerance. The
  alignment is computed once on part + minus and applied to both tracks, so
  they stay together; the decoder offset scales by the stretch factor.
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
- **I10-R3** Stretched tracks keep pitch within 5 cents and onsets within
  15 ms of `time / rate` (unit tests `stretch.test.ts`, 50–125 %).
- **I10-R2** A take at a slowed speed is analysed with the same thresholds in
  real time; its report states the speed.

## Acceptance criteria

- **I10-A1** On the drone fixture, a Check at 75 % with an in-tune voice is
  reported in tune (E2E `slow.spec.ts`); same at 60 % (stretched).
- **I10-A2** On Ref A at 50 %, the bass part and its notes stay in sync by
  ear and on the highway (real device).

## Risks

- **I10-K1** Storage: slowed renders roughly triple the audio size per song.
  They are only downloaded when a slowed speed is chosen.
- **I10-K2** Stretching cost: about 3 s of one core for a 4-minute song at
  50 % on a 2011 desktop (measured under load); memory of a decoded slowed
  set is 1/rate times the normal one.

## Validation log

| Date | Check | Result |
|---|---|---|
| 2026-11-11 | Importer | Slowed renders' onsets aligned with `MIDI time / rate` on a real song; durations scale as expected. |
| 2026-11-11 | E2E | I10-A1 passes; existing E2E suite still green. The in-tune check is load-sensitive (71 % once while a full re-import saturated the CPU; 2/2 green when re-run). |
| 2026-11-11 | I10-A2 | **Not verified yet**: real device. |
| 2026-11-12 | Free speed | Unit tests (pitch, onsets, level) and E2E at 60 % pass. **Not verified yet**: listening on real songs, stretching time on phones. |
