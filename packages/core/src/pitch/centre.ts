/**
 * Perceived ("centre") pitch of a sung trace: the raw curve averaged over about one vibrato
 * cycle, so vibrato and jitter do not move it while slides and note changes still do
 * (specs/05-visual-design.md §live trace). Same idea as a note's perceived pitch in DAW pitch
 * editors, computed continuously.
 *
 * The window is always CENTRE_WINDOW_S wide when the voiced run is long enough: centred where
 * frames on both sides exist, shifted backwards at the live head (causal, lag ≤ half a window)
 * and forwards at the start of a run. As soon as later frames arrive, earlier points are
 * recomputed with the centred window: the line settles behind the playhead.
 */

/** ≈ one vibrato cycle (4.5–7 Hz): residual of a ±60 cent vibrato stays under ~10 cents. */
export const CENTRE_WINDOW_S = 0.2;
/** Frames further apart than this belong to different voiced runs. */
const MAX_GAP_S = 0.06;

export interface PitchFrameLike {
  t: number;
  /** NaN when unvoiced. */
  midi: number;
  conf: number;
}

export function isVoicedFrame(f: PitchFrameLike, minConf = 0.35): boolean {
  return !Number.isNaN(f.midi) && f.conf >= minConf;
}

/**
 * Centre pitch for points[from..to) (NaN for unvoiced frames). Windows only use frames inside
 * that slice: pass a slice a little wider than what is needed.
 */
export function centrePitches(
  points: readonly PitchFrameLike[],
  from = 0,
  to = points.length,
  windowS = CENTRE_WINDOW_S,
  minConf = 0.35,
): Float64Array {
  const n = Math.max(0, to - from);
  const out = new Float64Array(n).fill(NaN);
  let i = from;
  while (i < to) {
    if (!isVoicedFrame(points[i]!, minConf)) {
      i++;
      continue;
    }
    // Voiced run [i, j).
    let j = i + 1;
    while (
      j < to &&
      isVoicedFrame(points[j]!, minConf) &&
      points[j]!.t - points[j - 1]!.t <= MAX_GAP_S
    )
      j++;
    const tStart = points[i]!.t;
    const tEnd = points[j - 1]!.t;
    // Sliding window [a, b) over the run with a running sum.
    let a = i;
    let b = i;
    let sum = 0;
    for (let k = i; k < j; k++) {
      const t = points[k]!.t;
      let lo = t - windowS / 2;
      let hi = t + windowS / 2;
      if (hi > tEnd) {
        lo -= hi - tEnd;
        hi = tEnd;
      }
      if (lo < tStart) {
        hi = Math.min(tEnd, hi + (tStart - lo));
        lo = tStart;
      }
      while (b < j && points[b]!.t <= hi) sum += points[b++]!.midi;
      while (a < b && points[a]!.t < lo) sum -= points[a++]!.midi;
      out[k - from] = b > a ? sum / (b - a) : points[k]!.midi;
    }
    i = j;
  }
  return out;
}

/** Centre pitch of the last frame (live), or NaN if it is unvoiced. */
export function centreAtEnd(
  points: readonly PitchFrameLike[],
  windowS = CENTRE_WINDOW_S,
  minConf = 0.35,
): number {
  const n = points.length;
  if (!n) return NaN;
  const tEnd = points[n - 1]!.t;
  let from = n - 1;
  while (from > 0 && points[from - 1]!.t >= tEnd - windowS - MAX_GAP_S) from--;
  const c = centrePitches(points, from, n, windowS, minConf);
  return c[c.length - 1]!;
}
