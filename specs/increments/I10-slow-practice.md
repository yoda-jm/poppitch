# I10 — Slow practice and working on weak passages

**Status:** In progress (implemented, real-device checks pending) · **Depends on:** I03, I06

## Goal

Learn a part slowly, then bring it back to tempo, and turn the report into
an action on the weakest passages.

## Scope

- **Slowed renders**: for each singable part the importer renders `part` and
  `minus` at 75 % and 50 % from the same MIDI with every tempo scaled
  (`slow75-*.mp3`, `slow50-*.mp3`, listed in `parts[].audio.slow`). No
  time-stretching: pitch is exact and the piano sounds natural. Full mix is
  not slowed. Older packages without `slow` simply offer 100 % only.
- **Time model**: a segment carries a `rate`; audio time = performance time /
  rate. The highway scrolls in performance time, so notes keep their
  positions; the analysis works in the singer's real time and maps results
  back to the score timeline (convergence and onset tolerances are in real
  milliseconds).
- **Speed selector** (100 / 75 / 50 %) in Practice; slowed files are loaded
  on first use, with progress shown.
- **Progressive loop**: when looping, each pass speeds up (e.g. 50 → 75 →
  100 %) and then stays at 100 %.
- **"À travailler en priorité"** in the report: the 2–3 weakest phrases, each
  with a button that loops it, starting slow when most notes are off.
- **Replay my whole take in the mix**: the recorded voice with the other
  parts, at the speed the take was sung; voice level in the mix panel.

## Requirements

- **I10-R1** Slowed renders pass the same onset check as normal ones
  (render onset within 5 ms of `MIDI time / rate`).
- **I10-R2** A take at a slowed speed is analysed with the same thresholds in
  real time; its report states the speed.

## Acceptance criteria

- **I10-A1** On the drone fixture, a Check at 75 % with an in-tune voice is
  reported in tune (E2E `slow.spec.ts`).
- **I10-A2** On Ref A at 50 %, the bass part and its notes stay in sync by
  ear and on the highway (real device).

## Risks

- **I10-K1** Storage: slowed renders roughly triple the audio size per song.
  They are only downloaded when a slowed speed is chosen.

## Validation log

| Date | Check | Result |
|---|---|---|
| 2026-11-11 | Importer | Slowed renders' onsets aligned with `MIDI time / rate` on a real song; durations scale as expected. |
| 2026-11-11 | E2E | I10-A1 passes; existing E2E suite still green. The in-tune check is load-sensitive (71 % once while a full re-import saturated the CPU; 2/2 green when re-run). |
| 2026-11-11 | I10-A2 | **Not verified yet**: real device. |
