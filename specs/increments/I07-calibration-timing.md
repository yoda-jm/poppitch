# I07 — Calibration and timing

**Status:** In progress (implemented, real-device checks pending) · **Depends on:** I05 (can start right after I05, in
parallel with I06, because live sync in I05 benefits from it)

## Goal

Know `L_total` (03 §3) for the singer's actual device path, with its
uncertainty and where it came from. Then turn on timing verdicts (early/late,
rushing/dragging) and the exact placement of the live wave.

## Three kinds of latency, kept separate

| Kind | How | Stored as |
|---|---|---|
| **Measured: device round trip** | Acoustic loopback: the app plays a test signal and records it back through the mic | `roundTripMs` ± spread, n trials |
| **Measured: singer offset** | Click-sync exercise: the singer sings "ta" on clicks | `singerOffsetMs` ± spread |
| **Manual adjustment** | By ear, against their own recording | `manualAdjustMs` |
| **Estimated** | Browser hints only (`outputLatency`, `baseLatency`, track `latency`) | `estimatedMs`, flagged as estimate |

`L_total = roundTripMs + manualAdjustMs` when a round trip exists, otherwise
`estimatedMs + manualAdjustMs`. The singer offset is **reported**, not
silently folded in: it is the singer's own habit (most people anticipate
clicks by a few tens of ms), which is exactly what the timing diagnostics
should show.

## Wizard steps

1. **Setup**: choose input device, output if `setSinkId` is available
   (otherwise say that output follows the system). Recommend a wired headset
   and a quiet room. Warn about Bluetooth.
2. **Input check**:
   - 3 s of silence → noise floor;
   - then a comfortable sustained "aaa" → level, clipping, voicing,
     detected range, confidence.

   No absolute pitch is required. If noise is too high, or a gate/AGC is
   detected (signal jumping between digital silence and level), show
   guidance.
3. **Round trip (acoustic loopback)**:
   - **With a headset**: "hold one earpiece against the microphone"
     (headset mic, or phone mic for wired earphones).
   - **With speakers**: keep the device where it is, at moderate volume.

   Then play a sequence of 8 short signals (log chirps 500 Hz–4 kHz,
   ~20 ms, at a safe level that ramps up only if nothing is detected). Each
   one is located by cross-correlation with the emitted signal at
   sub-millisecond resolution:
   - trials whose correlation peak is weak, or that are outliers (MAD > 3),
     are rejected;
   - the result is the median ± spread, and the number of accepted trials.

   The app states plainly that this is the **device** round trip (output +
   input buffering + air), not what the singer perceives inside their own
   head.
4. **Click sync**: 2 rounds of 8 clicks at the song's typical tempo (default
   90 bpm). The singer sings "ta" on each. Onsets are detected (energy +
   voicing), the first click of each round is ignored, and the result is
   median ± spread after round-trip compensation. If the spread > 40 ms, ask
   to retry.
5. **By-ear check**: play the recorded "ta"s with the clicks, compensated.
   A slider (±150 ms, 5 ms steps) adjusts until it "sounds together". Default
   0.
6. **Audio/visual sync**: the highway must show a note under the playhead
   at the moment it is *heard*, not when it is scheduled. The drawn playhead
   is placed at `p(c) − L_out_est − L_display`, where `L_display` is the
   screen pipeline delay (typically 1–3 frames). Measuring it:
   - **By eye and ear**: a bar flashes on the playhead line together with a
     click, repeatedly. A slider (±150 ms) shifts the flash until flash and
     click feel simultaneous. This gives `avOffsetMs`. It is fast and works on
     every device.
   - **Assisted (optional, later)**: with camera permission, film the screen
     flash while the mic records the click. The offset between the
     brightness jump in the video frames and the audio onset measures the
     A/V delay of the device without relying on perception. Limited by the
     camera frame rate (±16 ms at 60 fps; averaging over many flashes helps).
     Marked experimental, in the backlog until the by-eye method proves
     insufficient.

   `avOffsetMs` is stored in the profile with its source (manual/measured).
   It only moves drawing; it never changes timing measurements.
7. **Summary**: each value with its source (measured / estimated / manual),
   its uncertainty, and the date.

The user can skip steps 3–5; the profile then stays "estimated" and timing
verdicts carry a "not calibrated" badge.

## Profiles, persistence, invalidation

- A profile is keyed by input device ID, output device ID (if known), the
  context sample rate and the browser. No fingerprinting beyond what the app
  itself needs; device IDs are per-origin and resettable by the user.
- Stored in IndexedDB with: values, sources, spreads, trial count, timestamp,
  app version.
- **Invalidation**: on `devicechange`, a different device ID, or a different
  sample rate, the profile is not applied. A banner offers to recalibrate;
  until then, timing verdicts show "not calibrated". Never apply a stale
  profile silently.
- Settings: view profiles, recalibrate, delete one, delete all.

## Timing diagnostics enabled by this increment

Per 04 §3 and §5:

- per-note onset delta (only for notes with a clear onset: after a rest, a
  consonant, or a pitch change ≥ 1 semitone);
- phrase entry delta;
- rushing/dragging trend per phrase and over the take;
- summary sentence such as « Tu as tendance à anticiper les entrées après un
  silence (~40 ms) ».

## Requirements

- **I07-R1** The round-trip estimator is pure TS in `packages/core` (chirp
  generation, cross-correlation, outlier rejection) and tested on synthetic
  recordings with known delay, noise and reverb.
- **I07-R2** The output level of test signals is limited (≤ −12 dBFS peak by
  default, and the ramp-up stops at the first detection). A warning to lower
  the volume comes before playback.
- **I07-R3** Every timing value shown anywhere carries its calibration
  status.
- **I07-R4** Drift check: on takes > 2 min, compare the median onset delta of
  the first and last 30 s; log it, and show it if > 15 ms (03 §6).

## Acceptance criteria

- **I07-A1** Synthetic: known delays 20, 80 and 250 ms with noise at −30 dB
  are recovered within ±1 ms; a recording with no signal is rejected, not
  given a value.
- **I07-A2** E2E with Chrome's fake mic playing a WAV that contains the
  chirps at a known offset: the measured round trip matches within ±2 ms of
  the expected value for that path.
- **I07-A3** On real devices (one Android phone + wired headset, one iPhone +
  wired headset, one PC + USB headset, one Bluetooth headset), measure 5
  times each. Record median, spread, and whether a singer's synthetic
  "on-time" playback lands within ±20 ms after calibration.
- **I07-A4** Unplugging the headset mid-session invalidates the profile and
  shows the banner.

## Risks and open questions

- **I07-K1** Some headsets do not leak enough sound into their own mic, even
  pressed together. Fallback: the phone/PC built-in mic for the loopback, then
  a constant correction for headset vs built-in input (measured in A3).
- **I07-K2** Bluetooth latency varies over time. Mark Bluetooth profiles as
  "unstable" and widen timing tolerances for them.

## Validation log

| Date | Check | Result |
|---|---|---|
| 2026-11-11 | I07-A1 | Round trip 20/80/250 ms recovered within ±1 ms with noise and reverb; silent recording rejected. Click-sync detects a 30 ms anticipation within ±5 ms. |
| 2026-11-11 | Wizard | All steps implemented (input check, loopback, clicks, by ear, audio/visual, summary); profile invalidated on device change. |
| 2026-11-11 | I07-A2/A3/A4 | **Not verified yet**: needs real headsets and phones. |
