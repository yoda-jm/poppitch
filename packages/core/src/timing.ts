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
 * Count-in clicks before starting at `startP` (performance time), on the song's beat grid:
 * from the middle of a beat, the music enters where it is in the bar, after clicks that fall
 * where the beats are; a pickup measure is counted from the right beat (I04-R4). Accents fall
 * on the downbeats of that grid. Clicks are strictly before `startP`.
 */
export function countInTimes(
  beats: readonly BeatLike[],
  startP: number,
  bars: number,
  beatsPerBar: number,
): { p: number; accent: boolean }[] {
  if (bars <= 0 || beats.length < 2) return [];
  // The first beat at or after the start (the music's next beat).
  let i = beats.findIndex((b) => b.seconds >= startP - 1e-6);
  if (i < 0) i = beats.length - 1;
  const cur = beats[i]!;
  const near = i + 1 < beats.length ? beats[i + 1]! : beats[i - 1]!;
  const spacing =
    Math.abs(near.seconds - cur.seconds) > 1e-3 ? Math.abs(near.seconds - cur.seconds) : 0.5;
  // Beats from the anchor to the next downbeat (0 when the anchor is one).
  let toDownbeat = 0;
  while (i + toDownbeat < beats.length && !beats[i + toDownbeat]!.downbeat) toDownbeat++;
  if (i + toDownbeat >= beats.length) toDownbeat = 0;
  const n = bars * beatsPerBar;
  const out: { p: number; accent: boolean }[] = [];
  for (let k = n; k >= 1; k--) {
    const p = cur.seconds - k * spacing;
    if (p >= startP - 1e-6) continue;
    out.push({ p, accent: (k + toDownbeat) % beatsPerBar === 0 });
  }
  return out;
}
