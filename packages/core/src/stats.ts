export function median(values: readonly number[]): number {
  if (values.length === 0) return NaN;
  const a = [...values].sort((x, y) => x - y);
  const m = a.length >> 1;
  return a.length % 2 ? a[m]! : (a[m - 1]! + a[m]!) / 2;
}

/** Median absolute deviation (unscaled). */
export function mad(values: readonly number[], center = median(values)): number {
  return median(values.map((v) => Math.abs(v - center)));
}

/** Robust standard deviation estimate: 1.4826 * MAD. */
export function robustSpread(values: readonly number[]): number {
  return 1.4826 * mad(values);
}

export function mean(values: readonly number[]): number {
  if (values.length === 0) return NaN;
  let s = 0;
  for (const v of values) s += v;
  return s / values.length;
}

export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return NaN;
  const a = [...values].sort((x, y) => x - y);
  const idx = Math.min(a.length - 1, Math.max(0, (a.length - 1) * p));
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return a[lo]! + (a[hi]! - a[lo]!) * (idx - lo);
}

/** Theil–Sen slope estimator; subsamples to keep O(n^2) bounded. */
export function theilSenSlope(
  xs: readonly number[],
  ys: readonly number[],
  maxPoints = 80,
): number {
  const n = xs.length;
  if (n < 2) return NaN;
  const step = Math.max(1, Math.floor(n / maxPoints));
  const slopes: number[] = [];
  for (let i = 0; i < n; i += step) {
    for (let j = i + step; j < n; j += step) {
      const dx = xs[j]! - xs[i]!;
      if (dx !== 0) slopes.push((ys[j]! - ys[i]!) / dx);
    }
  }
  return median(slopes);
}

/** Rejects outliers further than k * MAD-based spread from the median. */
export function rejectOutliers(values: readonly number[], k = 3, minSpread = 0): number[] {
  if (values.length < 3) return [...values];
  const m = median(values);
  const s = Math.max(robustSpread(values), minSpread);
  if (s === 0) return values.filter((v) => v === m);
  return values.filter((v) => Math.abs(v - m) <= k * s);
}
