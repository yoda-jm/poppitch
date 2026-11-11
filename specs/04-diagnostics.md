# 04 — Diagnostics

Definitions of every measurement shown to the singer. Each result carries:
the measured value, its resolution, the frames it was computed from (time
window), a confidence, and a status. All thresholds are configurable; the
values below are **initial defaults to be tuned on real takes**, not
validated pedagogy.

## 1. Observations (frames)

For each analysis frame:

| Field | Meaning |
|---|---|
| `p` | Performance time of the frame centre (latency compensated, see 03) |
| `f0Hz` | Estimated fundamental, or null |
| `midi` | `69 + 12 · log2(f0Hz / tuningA4Hz)` (fractional) |
| `confidence` | 0–1 from the detector (clarity / aperiodicity) |
| `rmsDb` | Frame level in dBFS |
| `voiced` | `confidence ≥ C_voiced` and `rmsDb ≥ noiseFloor + 12 dB` |
| `flags` | `clipped`, `lowLevel`, `outOfRange`, `octaveSuspect` |

Analysis parameters:

| Parameter | Live (I05) | Offline (I06) |
|---|---|---|
| Hop | 10 ms | 5 ms |
| Window | ≥ 3 periods of the part's lowest note − 3 semitones | same, plus a short window (≥ 2 periods) for attacks |
| Search range | part range ± 13 semitones (keeps octave errors visible) | same |
| Smoothing | median of 5 frames, **display only** | none for measurements |

Example: a bass part whose lowest note is E2 (82 Hz) uses a lowest search
frequency of ~65 Hz, so a window of ≥ 46 ms (2048 samples at 44.1 kHz).

Raw observations are always kept. Smoothed values are never used to measure
an onset or a convergence time.

## 2. Assigning frames to notes

For each target note `[s, e]` of the chosen part:

1. **Search window**: `[s − 250 ms, e + 150 ms]`, clipped to the
   neighbouring notes.
2. **Voiced onset** `t_on`: first time in the window where voiced frames run
   continuously for ≥ 40 ms. When the previous note was voiced without a gap
   (legato), the boundary is the first frame closer to this note's pitch than
   to the previous one.
3. **Voiced end** `t_off`: last voiced frame before the next note's boundary.
4. **Coverage**: duration of voiced frames in `[s, e]` divided by `e − s`.

Notes shorter than 150 ms ("short notes") only get presence and mean pitch;
no attack or convergence analysis.

## 3. Per-note measurements

`c(t)` is the deviation in cents from the target pitch. For divisi, `c(t)` is
measured against each pitch and the note uses the pitch with the smallest
absolute sustain median (D4).

| Measurement | Definition | Default thresholds |
|---|---|---|
| **Onset delta** | `t_on − s` in ms (positive = late). Resolution = hop. Requires calibration (I07), otherwise "not calibrated". | in time: ±60 ms · slightly early/late: 60–150 ms · clearly: > 150 ms |
| **Attack pitch** | Median `c` over the first 30 ms after `t_on`. Direction: below / above / on target. | on target: \|c\| ≤ 30 |
| **Convergence time** | From `t_on` to the first time `c` enters ±T_conv and stays there ≥ 80 ms. If never: "did not settle". | T_conv = 25 cents |
| **Sustain intonation** | Median `c` from convergence (or 30% of the note if it never settled) to 85% of the note. Spread = 1.4826 · MAD. | in tune: \|median\| ≤ 20 · slightly sharp/flat: 20–50 · clearly: > 50 |
| **Drift** | Robust slope of `c` over the sustain (Theil–Sen), cents per second. Only for sustains ≥ 600 ms. | reported if \|slope\| · duration > 25 cents |
| **Release** | `t_off − e`. Early release if < −150 ms on a note ≥ 500 ms. Held into a rest if > +200 ms. | |
| **Neighbouring note** | Sustain median within ±35 cents of another semitone, with the median off target by ≥ 70 cents, stable (spread < 30). Reported as "+1 semitone", "−2 semitones"... | |
| **Octave** | Median ≈ ±1200 ± 50 cents. Reported only if confidence ≥ 0.8 and it lasts ≥ 200 ms; otherwise marked `octaveSuspect` (likely detector error). | |
| **Missed** | Coverage < 20% with good input level overall. | |
| **Vibrato** (descriptor) | Periodic modulation of `c` at 4–8 Hz, extent 20–150 cents, ≥ 2 cycles. When present, sustain median and convergence use the cycle-averaged pitch and spread is not counted as instability. | |

## 4. Note status

| Status | When |
|---|---|
| `uncertain` | Coverage < 50%, or mean confidence < C_report, or clipping/low level on the note |
| `missed` | See above |
| `ok` | Sustain in tune, attack on target or converged within 150 ms, onset in time (if calibrated) |
| `toWork` | Any measurement in "clearly" range, or neighbouring note, or did not settle |
| `note` | Everything else ("slightly" results): shown, not highlighted |

Exceptions:

- **Glissando-flagged notes** (`glissandoIn`): no attack direction or
  convergence; sustain only.
- **Short notes**: presence and mean pitch only.
- **Grace notes**: never scored.
- Low-confidence frames during consonants or breaths are ignored. They never
  count as a wrong note.

## 5. Phrase and take summaries

- **Phrase:** median sustain deviation, share of `ok` notes among evaluable
  notes, entry delta of the first note, and a timing trend (robust slope of
  onset deltas across the phrase: rushing / dragging) when ≥ 5 notes have a
  clear onset.
- **Take:** coverage of evaluable notes, distribution of sustain deviation,
  median absolute deviation, onset delta median and spread, list of `toWork`
  notes. **No global percentage is shown if fewer than 60% of notes are
  evaluable.** Coverage is always shown next to any aggregate.

## 6. Wording

Rules:

- describe, don't judge;
- give the value and its resolution ("~", rounded to 5 cents and 10 ms);
- state uncertainty.

All strings are in `i18n`. Example French templates (the UI language):

| Case | Template |
|---|---|
| Attack below, converged | « Attaque ~{cents} cents en dessous, stabilisée en ~{ms} ms » |
| Did not settle | « La note ne s'est pas stabilisée (en moyenne ~{cents} cents {au-dessus/en dessous}) » |
| Sustain slightly flat | « Tenue un peu basse (~{cents} cents) » |
| Drift | « La note descend d'environ {cents} cents pendant la tenue » |
| Neighbouring note | « Ressemble à la note {un demi-ton au-dessus} » |
| Late entry | « Entrée ~{ms} ms en retard » |
| Uncertain | « Pas assez de signal fiable pour juger cette note » |
| Divisi | « Ligne {haute/basse} du divisi, juste » |

## 7. Pitch tolerance and strictness presets

**Pitch tolerance** is set in commas (1 comma = 1/9 of a whole tone ≈ 22.2
cents, as taught in French solfège), from ±0.5 to ±3 in quarter steps,
default **±1 comma** (≈ 22 cents, a realistic band for amateur choir
practice). It sets the in-tune band (`sustainInTuneCents`, also the live
green band); the other pitch bands (attack, convergence, clear deviation,
drift) keep their ratio to it. Classification bands (neighbour/octave snap)
do not move.

The **strictness preset** (shown as "rhythmic strictness") scales the timing
bands only: **Relaxed** (×1.5), **Normal** (×1), **Demanding** (×0.7).

The preset, the tolerance and the exact thresholds are stored with each take
so old reports stay explainable. Takes recorded before the tolerance setting
existed have no tolerance: their preset scales pitch bands too, as it did.
