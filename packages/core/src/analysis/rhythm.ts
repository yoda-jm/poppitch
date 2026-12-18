/**
 * Take analysis of a rhythm part (vocal or body percussion): only the timing of each hit is
 * judged. Hits are found as sharp rises of the level; each notated note takes the nearest hit
 * around its start. Pure, deterministic, no DOM. Frames in performance time, their `t` being
 * when their level was measured.
 */
import { median, percentile, robustSpread } from "../stats";
import type {
  AnalysisInput,
  NoteResult,
  NoteStatus,
  PhraseResult,
  TakeReport,
  TakeSummary,
} from "./analyze";

/** Hit detection settings. */
export const RHYTHM = {
  /** Rise of the level over the last `riseWindowS` that makes a hit. */
  riseDb: 9,
  riseWindowS: 0.03,
  /** A hit stands at least this far above the take's quiet level. */
  aboveFloorDb: 12,
  /** No second hit closer than this to the previous one. */
  refractoryS: 0.06,
  /** Furthest a hit may be from its note (also at most half the gap to the neighbours). */
  searchS: 0.25,
};

/** Times of the hits in the frames (seconds), and the quiet level used. */
export function detectHits(frames: readonly { t: number; rmsDb: number }[]): {
  hits: number[];
  floorDb: number;
} {
  const db = frames.map((f) => (Number.isFinite(f.rmsDb) ? f.rmsDb : -120));
  if (!db.length) return { hits: [], floorDb: -120 };
  const floorDb = percentile(db, 0.1);
  const hits: number[] = [];
  let lo = 0;
  for (let i = 1; i < frames.length; i++) {
    const t = frames[i]!.t;
    while (frames[lo]!.t < t - RHYTHM.riseWindowS) lo++;
    let min = Infinity;
    let minAt = lo;
    for (let j = lo; j < i; j++)
      if (db[j]! < min) {
        min = db[j]!;
        minAt = j;
      }
    if (db[i]! - min < RHYTHM.riseDb || db[i]! < floorDb + RHYTHM.aboveFloorDb) continue;
    const last = hits[hits.length - 1];
    if (last !== undefined && t - last < RHYTHM.refractoryS) continue;
    // The hit starts where the rise passes a third of its height.
    const th = min + (db[i]! - min) / 3;
    let k = minAt;
    while (k < i && db[k]! < th) k++;
    hits.push(frames[k]!.t);
  }
  return { hits, floorDb };
}

export function analyzeRhythm(input: AnalysisInput): TakeReport {
  const th = input.thresholds;
  const frames = input.frames.filter(
    (f) => f.t >= input.range.fromSeconds - 0.5 && f.t <= input.range.toSeconds + 0.5,
  );
  const hop =
    frames.length > 1 ? (frames[frames.length - 1]!.t - frames[0]!.t) / (frames.length - 1) : 0;
  const { hits, floorDb } = detectHits(frames);
  const notes = [...input.notes].sort((a, b) => a.startSeconds - b.startSeconds);
  const used = new Set<number>();
  const found: (number | null)[] = notes.map((n, i) => {
    const prev = notes[i - 1]?.startSeconds;
    const next = notes[i + 1]?.startSeconds;
    const s = n.startSeconds;
    const from = s - Math.min(RHYTHM.searchS, prev === undefined ? Infinity : (s - prev) / 2);
    const to = s + Math.min(RHYTHM.searchS, next === undefined ? Infinity : (next - s) / 2);
    let best = -1;
    hits.forEach((h, k) => {
      if (used.has(k) || h < from || h > to) return;
      if (best < 0 || Math.abs(h - s) < Math.abs(hits[best]! - s)) best = k;
    });
    if (best < 0) return null;
    used.add(best);
    return hits[best]!;
  });
  // Without a measured latency, judge the timing against the take's own median offset: a
  // steady delay of the device then cancels out, rushing and dragging still show.
  const deltas = found
    .map((h, i) => (h === null ? null : (h - notes[i]!.startSeconds) * 1000))
    .filter((x): x is number => x !== null);
  const offset = !input.calibrated && deltas.length >= 3 ? median(deltas) : 0;
  const anySound = hits.length > 0;

  const results: NoteResult[] = notes.map((n, i) => {
    const h = found[i] ?? null;
    const r: NoteResult = {
      noteId: n.id,
      status: "ok",
      reasons: [],
      window: { fromSeconds: n.startSeconds, toSeconds: n.endSeconds },
      resolutionMs: hop * 1000,
      coverage: h === null ? 0 : 1,
      meanConfidence: 1,
      targetMidi: n.pitches[0] ?? 0,
      divisiLine: null,
      onsetSeconds: h,
      onsetClear: h !== null,
      onsetDeltaMs: h === null ? null : (h - n.startSeconds) * 1000 - offset,
      attackCents: null,
      attackDirection: null,
      convergenceMs: null,
      converged: null,
      sustainMedianCents: null,
      sustainSpreadCents: null,
      driftTotalCents: null,
      releaseDeltaMs: null,
      neighbourSemitones: null,
      octave: null,
      vibrato: null,
    };
    if (r.onsetDeltaMs === null) {
      r.status = anySound ? "missed" : "uncertain";
      if (!anySound) r.reasons.push("noSignal");
      return r;
    }
    const d = r.onsetDeltaMs;
    if (Math.abs(d) > th.onsetClearMs) {
      r.reasons.push(d < 0 ? "earlyClear" : "lateClear");
      r.status = "toWork";
    } else if (Math.abs(d) > th.onsetInTimeMs) {
      r.reasons.push(d < 0 ? "early" : "late");
      r.status = "note";
    }
    return r;
  });

  const byId = new Map(results.map((x) => [x.noteId, x]));
  const phrases: PhraseResult[] = [];
  for (const p of input.phrases) {
    const rs = p.noteIds.map((id) => byId.get(id)).filter((x): x is NoteResult => !!x);
    if (!rs.length) continue;
    const ev = rs.filter((x) => x.status !== "uncertain");
    const ok = ev.filter((x) => x.status === "ok").length;
    phrases.push({
      id: p.id,
      noteIds: rs.map((x) => x.noteId),
      evaluable: ev.length,
      ok,
      okShare: ev.length ? ok / ev.length : null,
      medianSustainCents: null,
      entryDeltaMs: rs[0]!.onsetDeltaMs,
      timingTrendMsPerS: null,
    });
  }

  const count = (s: NoteStatus) => results.filter((x) => x.status === s).length;
  const ev = results.filter((x) => x.status !== "uncertain");
  const onsets = results.map((x) => x.onsetDeltaMs).filter((x): x is number => x !== null);
  const entries = phrases.map((p) => p.entryDeltaMs).filter((x): x is number => x !== null);
  const evaluableShare = results.length ? ev.length / results.length : 0;
  const summary: TakeSummary = {
    notes: results.length,
    evaluable: ev.length,
    evaluableShare,
    ok: count("ok"),
    note: count("note"),
    toWork: count("toWork"),
    uncertain: count("uncertain"),
    missed: count("missed"),
    showAggregate: evaluableShare >= th.aggregateMinEvaluableShare,
    okShare: ev.length ? count("ok") / ev.length : null,
    medianAbsSustainCents: null,
    medianSustainCents: null,
    onsetMedianMs: onsets.length ? median(onsets) : null,
    onsetSpreadMs: onsets.length >= 3 ? robustSpread(onsets) : null,
    entryMedianMs: entries.length ? median(entries) : null,
    noiseFloorDb: floorDb,
    voicedShare: 0,
    calibrated: input.calibrated,
    rhythm: true,
  };
  return { notes: results, phrases, extras: [], summary, thresholds: th, hopSeconds: hop };
}
