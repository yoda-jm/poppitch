import type { PitchFrame } from "./types";

/**
 * Removes brief pitch jumps that come straight back (2026-12-11): with a hot input, the harmonic
 * detector flips to the octave (or another harmonic) for a few frames with full confidence, which
 * draws vertical spikes and spoils the note medians. A sung jump stays; a flip shorter than
 * `maxRunS` that departs by more than `jumpSemitones` from the local median is made unvoiced.
 * The median is taken over ±`windowS`, so the frames on each side of a real interval are safe.
 */
export function despike<F extends PitchFrame>(
  frames: F[],
  opts: { minConfidence?: number; jumpSemitones?: number; maxRunS?: number; windowS?: number } = {},
): F[] {
  const minConf = opts.minConfidence ?? 0.35;
  const jump = opts.jumpSemitones ?? 3;
  const maxRun = opts.maxRunS ?? 0.04;
  const win = opts.windowS ?? 0.06;
  const n = frames.length;
  const midi = new Float64Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    const f = frames[i]!;
    if (f.f0Hz !== null && f.f0Hz > 0 && f.confidence >= minConf)
      midi[i] = 12 * Math.log2(f.f0Hz / 440) + 69;
  }
  const off = new Uint8Array(n);
  let lo = 0;
  let hi = 0;
  const buf: number[] = [];
  for (let i = 0; i < n; i++) {
    if (Number.isNaN(midi[i]!)) continue;
    const t = frames[i]!.t;
    while (frames[lo]!.t < t - win) lo++;
    if (hi < i) hi = i;
    while (hi + 1 < n && frames[hi + 1]!.t <= t + win) hi++;
    buf.length = 0;
    for (let j = lo; j <= hi; j++) if (!Number.isNaN(midi[j]!)) buf.push(midi[j]!);
    buf.sort((a, b) => a - b);
    if (Math.abs(midi[i]! - buf[buf.length >> 1]!) > jump) off[i] = 1;
  }
  const out = frames.slice();
  for (let i = 0; i < n;) {
    if (!off[i]) {
      i++;
      continue;
    }
    let j = i;
    while (
      j + 1 < n &&
      (off[j + 1] || Number.isNaN(midi[j + 1]!)) &&
      frames[j + 1]!.t - frames[i]!.t <= maxRun + 1e-9
    )
      j++;
    while (j > i && !off[j]) j--;
    if (frames[j]!.t - frames[i]!.t <= maxRun - 1e-9 || j === i)
      for (let k = i; k <= j; k++)
        if (off[k]) out[k] = { ...frames[k]!, f0Hz: null, confidence: 0 };
    i = j + 1;
  }
  return out;
}
