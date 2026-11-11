/** Playback segments and performance time (specs/03-time-model.md). */

export interface Segment {
  id: number;
  /** Performance time at which playback starts. */
  p0: number;
  /** AudioContext time at which p0 is played. */
  c0: number;
  /**
   * Playback speed (performance seconds per context second): 1 = as written, 0.5 = half
   * speed. Absent on segments recorded before slow-down existed (= 1).
   */
  rate?: number;
}

export function segmentRate(seg: Segment): number {
  return seg.rate && seg.rate > 0 ? seg.rate : 1;
}

export function perfTimeAt(seg: Segment, contextTime: number): number {
  return seg.p0 + (contextTime - seg.c0) * segmentRate(seg);
}

export function contextTimeAt(seg: Segment, perfTime: number): number {
  return seg.c0 + (perfTime - seg.p0) / segmentRate(seg);
}

/** Performance time of a captured frame, compensated by the total latency (03 §3). */
export function voicePerfTime(
  seg: Segment,
  frameContextTime: number,
  latencyTotalSeconds: number,
): number {
  return perfTimeAt(seg, frameContextTime - latencyTotalSeconds);
}

export interface BeatLike {
  seconds: number;
  downbeat: boolean;
}

/**
 * Count-in clicks before starting at `startP` (performance time).
 * Uses the beat spacing around the start; aligns to the beat grid so that a pickup
 * measure is counted from the right beat (I04-R4).
 */
export function countInTimes(
  beats: readonly BeatLike[],
  startP: number,
  bars: number,
  beatsPerBar: number,
): { p: number; accent: boolean }[] {
  if (bars <= 0 || beats.length < 2) return [];
  // Beat spacing at the start position.
  let i = beats.findIndex((b) => b.seconds >= startP - 1e-6);
  if (i < 0) i = beats.length - 1;
  const next = beats[Math.min(beats.length - 1, i + 1)]!;
  const cur = beats[i]!;
  const spacing = next.seconds - cur.seconds > 0 ? next.seconds - cur.seconds : 0.5;
  // The first grid beat at or after startP.
  const anchor = cur.seconds;
  const n = bars * beatsPerBar;
  const out: { p: number; accent: boolean }[] = [];
  for (let k = n; k >= 1; k--) {
    const p = anchor - k * spacing;
    out.push({ p, accent: (n - k) % beatsPerBar === 0 });
  }
  return out;
}
