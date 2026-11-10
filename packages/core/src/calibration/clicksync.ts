/** Click-sync exercise (I07 step 4): find sung "ta" onsets after each click. */
import { median, rejectOutliers, robustSpread } from "../stats";

/** Onset = first 2 ms block whose energy exceeds the noise floor by `riseDb` within the window. */
export function detectOnset(
  x: Float32Array,
  sampleRate: number,
  from: number,
  to: number,
  noiseFloorDb: number,
  riseDb = 15,
): number | null {
  const block = Math.max(1, Math.round(0.002 * sampleRate));
  const a = Math.max(0, Math.floor(from * sampleRate));
  const b = Math.min(x.length, Math.floor(to * sampleRate));
  for (let i = a; i + block <= b; i += block) {
    let s = 0;
    for (let j = i; j < i + block; j++) s += x[j]! * x[j]!;
    const db = 10 * Math.log10(s / block + 1e-12);
    if (db >= noiseFloorDb + riseDb) return i / sampleRate;
  }
  return null;
}

export function noiseFloorDb(
  x: Float32Array,
  sampleRate: number,
  from: number,
  to: number,
): number {
  const a = Math.max(0, Math.floor(from * sampleRate));
  const b = Math.min(x.length, Math.floor(to * sampleRate));
  const block = Math.round(0.01 * sampleRate);
  const vals: number[] = [];
  for (let i = a; i + block <= b; i += block) {
    let s = 0;
    for (let j = i; j < i + block; j++) s += x[j]! * x[j]!;
    vals.push(10 * Math.log10(s / block + 1e-12));
  }
  return vals.length ? median(vals) : -90;
}

export interface ClickSyncResult {
  offsetsMs: (number | null)[];
  medianMs: number | null;
  spreadMs: number | null;
  accepted: number;
}

/**
 * clickTimes are the times (in the recording time base, already round-trip compensated)
 * at which clicks were heard. Searches each onset within ±40% of the click interval.
 */
export function analyzeClickSync(
  x: Float32Array,
  sampleRate: number,
  clickTimes: readonly number[],
  floorDb: number,
  skipFirst = 1,
): ClickSyncResult {
  const interval = clickTimes.length > 1 ? clickTimes[1]! - clickTimes[0]! : 0.6;
  const offsets = clickTimes.map((t, i) => {
    if (i < skipFirst) return null;
    const on = detectOnset(x, sampleRate, t - 0.4 * interval, t + 0.4 * interval, floorDb);
    return on === null ? null : (on - t) * 1000;
  });
  const vals = rejectOutliers(
    offsets.filter((v): v is number => v !== null),
    3,
    8,
  );
  return {
    offsetsMs: offsets,
    medianMs: vals.length >= 3 ? median(vals) : null,
    spreadMs: vals.length >= 3 ? robustSpread(vals) : null,
    accepted: vals.length,
  };
}
