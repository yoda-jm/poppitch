# 03 — Time model

One clock, one origin. Everything (notes, audio, captured voice, analysis) is
expressed in **performance time** `p`, in seconds.

## 1. Performance time

- `p = 0` is the start of the first measure occurrence, which is also time 0
  of the MIDI file exported by MuseScore and sample 0 of every rendered audio
  file (after correcting `measuredStartOffsetMs`).
- Repeats are unrolled: `p` increases monotonically through the song as
  played. A measure played twice has two occurrences with different `p`
  ranges.
- During a count-in, `p` is negative.

## 2. Playback clock

Playback uses the `AudioContext` clock `c` (`context.currentTime`), never UI
timers.

A **playback segment** starts when the app schedules audio at context time
`c0` (at least 100 ms in the future, for scheduling safety) from performance
time `p0`. During the segment, at rate 1:

```
p(c) = p0 + (c − c0)
```

- Every play, seek, loop iteration or resume after pause opens a new segment
  `(segmentId, p0, c0)`.
- Count-in clicks are scheduled at `c0 − n · beatDuration`, i.e. at negative
  `p` relative to the segment start.
- All tracks of a segment (part, minus, metronome) are started with the same
  `c0`, so they stay sample-aligned.
- The UI reads `context.currentTime` (plus `getOutputTimestamp()` where
  available) on each animation frame to draw the playhead.

## 3. Latencies

| Symbol | What | Source |
|---|---|---|
| `L_out` | From a sample scheduled at `c` to sound reaching the ears | `outputLatency` / `baseLatency` hints, device dependent; Bluetooth adds 100–300 ms |
| `L_in` | From sound hitting the mic to the frame being stamped in the worklet | Track `latency` hint where available; otherwise unknown |
| `L_total` | `L_out + L_in` as experienced by a singer | **Measured by calibration** (I07) |

A singer who sings exactly with what they hear produces sound at physical
time `c + L_out` for audio scheduled at `c`. That sound is stamped by the
worklet around `c + L_out + L_in`. So a captured frame stamped at context
time `c_k` is mapped to:

```
p_voice(c_k) = p0 + (c_k − c0) − L_total
```

`L_total` comes from the active calibration profile. Until a profile exists,
timing verdicts are marked "not calibrated" and only pitch is judged (pitch
diagnostics tolerate a ±100 ms misalignment because note windows are searched
around the expected onset; see 04).

## 4. Capture stamping

- The worklet knows `currentFrame` for each 128-frame block. It sends chunks
  `{ segmentId, firstFrame, samples }`.
- Context time of a frame: `c_k = k / sampleRate`.
- The mic stream is resampled by the browser to the context sample rate; the
  app records the actual `sampleRate` with each take.
- Frames captured outside a segment (paused, stopped) are discarded. Frames
  during the count-in are kept so that early entries can be measured.

## 5. Loop A–B

Each loop iteration is a new segment. Each iteration produces its own
sub-take, analysed separately, so iterations can be compared.

## 6. Clock drift

Input and output can be different hardware clocks (e.g. USB mic + other
output). Over 3 minutes, 100 ppm of drift gives ~18 ms. v1 does not correct
it. The risk is recorded, and it is measured in I07 by comparing timing
offsets at the start and end of long takes.

## 7. Invariants (tested)

1. For any note, the audio sample at `startSeconds · sampleRate` in its
   rendered file is within ±5 ms of the note's onset (importer check, I03).
2. A seek to `p` followed by play produces audio whose content at `p` matches
   the file at `p` (±1 render quantum).
3. Pause then resume does not shift `p` by more than one render quantum.
4. With a simulated `L_total`, a synthetic voice placed exactly on the notes
   is reported with an onset delta of 0 ± (hop + 2 ms) (I07).
