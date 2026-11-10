/** Round-trip latency measurement by acoustic loopback (I07 step 3). */
import { crossCorrelate } from "../fft";
import { median, rejectOutliers, robustSpread } from "../stats";

/** Logarithmic chirp with a Hann envelope. */
export function makeChirp(sampleRate: number, f0 = 500, f1 = 4000, duration = 0.02): Float32Array {
  const n = Math.round(duration * sampleRate);
  const out = new Float32Array(n);
  const k = Math.log(f1 / f0);
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const phase = ((2 * Math.PI * f0 * duration) / k) * (Math.exp((t / duration) * k) - 1);
    const env = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    out[i] = Math.sin(phase) * env;
  }
  return out;
}

export interface Trial {
  /** Measured delay in seconds, or null if rejected. */
  delay: number | null;
  /** Normalized correlation peak (0–1). */
  strength: number;
}

/**
 * Locates `template` in `recording` within [searchFrom, searchTo] samples.
 * Returns the sub-sample position and the normalized correlation at the peak.
 */
export function locate(
  recording: Float32Array,
  template: Float32Array,
  searchFrom: number,
  searchTo: number,
): { position: number; strength: number } {
  const from = Math.max(0, Math.floor(searchFrom));
  const to = Math.min(recording.length - template.length, Math.ceil(searchTo));
  if (to <= from) return { position: from, strength: 0 };
  const seg = recording.subarray(from, to + template.length);
  const r = crossCorrelate(seg, template);
  let best = 0;
  for (let i = 1; i <= to - from; i++) if (r[i]! > r[best]!) best = i;
  let pos = best;
  if (best > 0 && best < to - from) {
    const a = r[best - 1]!;
    const b = r[best]!;
    const c = r[best + 1]!;
    const den = a - 2 * b + c;
    if (den !== 0) pos = best + (0.5 * (a - c)) / den;
  }
  let et = 0;
  for (const v of template) et += v * v;
  let es = 0;
  for (let i = best; i < best + template.length && i < seg.length; i++) es += seg[i]! * seg[i]!;
  const strength = es > 0 && et > 0 ? r[best]! / Math.sqrt(es * et) : 0;
  return { position: from + pos, strength };
}

export interface RoundTripResult {
  medianMs: number | null;
  spreadMs: number | null;
  accepted: number;
  total: number;
  trials: Trial[];
}

/**
 * Measures the round trip from a recording that contains the chirp emitted at known
 * sample positions (in the recording's time base). Rejects weak and outlier trials.
 */
export function measureRoundTrip(
  recording: Float32Array,
  sampleRate: number,
  template: Float32Array,
  emittedAt: readonly number[],
  maxDelaySeconds = 0.6,
  minStrength = 0.3,
): RoundTripResult {
  const trials: Trial[] = emittedAt.map((pos) => {
    const { position, strength } = locate(
      recording,
      template,
      pos,
      pos + maxDelaySeconds * sampleRate,
    );
    return { delay: strength >= minStrength ? (position - pos) / sampleRate : null, strength };
  });
  const delays = trials.map((t) => t.delay).filter((d): d is number => d !== null);
  const kept = rejectOutliers(delays, 3, 0.0005);
  return {
    medianMs: kept.length >= 3 ? median(kept) * 1000 : null,
    spreadMs: kept.length >= 3 ? robustSpread(kept) * 1000 : null,
    accepted: kept.length >= 3 ? kept.length : 0,
    total: emittedAt.length,
    trials,
  };
}
