/**
 * Offline take analysis (specs/04-diagnostics.md). Pure, deterministic, no DOM.
 * Input frames must already be in performance time (latency compensated).
 */
import { hzToMidi } from "../music";
import { mean, median, percentile, robustSpread, theilSenSlope } from "../stats";
import type { Thresholds } from "./thresholds";

export interface ObsFrame {
  t: number;
  f0Hz: number | null;
  confidence: number;
  rmsDb: number;
  clipped?: boolean;
}

export interface TargetNote {
  id: string;
  startSeconds: number;
  endSeconds: number;
  pitches: number[];
  flags: readonly string[];
}

export interface PhraseDef {
  id: string;
  noteIds: string[];
}

export type NoteStatus = "ok" | "note" | "toWork" | "uncertain" | "missed";

export type Reason =
  | "attackBelow"
  | "attackAbove"
  | "notSettled"
  | "slowSettle"
  | "sustainFlatSlight"
  | "sustainSharpSlight"
  | "sustainFlat"
  | "sustainSharp"
  | "sustainFlatClear"
  | "sustainSharpClear"
  | "unstable"
  | "driftDown"
  | "driftUp"
  | "neighbour"
  | "octave"
  | "octaveSuspect"
  | "early"
  | "late"
  | "earlyClear"
  | "lateClear"
  | "earlyRelease"
  | "heldIntoRest"
  | "clipping"
  | "lowConfidence"
  | "lowCoverage"
  | "noSignal"
  | "vibrato"
  | "glissando"
  | "shortNote";

export interface NoteResult {
  noteId: string;
  status: NoteStatus;
  reasons: Reason[];
  window: { fromSeconds: number; toSeconds: number };
  resolutionMs: number;
  coverage: number;
  meanConfidence: number;
  targetMidi: number;
  divisiLine: "upper" | "lower" | null;
  onsetSeconds: number | null;
  onsetClear: boolean;
  onsetDeltaMs: number | null;
  attackCents: number | null;
  attackDirection: "below" | "above" | "on" | null;
  convergenceMs: number | null;
  converged: boolean | null;
  sustainMedianCents: number | null;
  sustainSpreadCents: number | null;
  driftTotalCents: number | null;
  releaseDeltaMs: number | null;
  neighbourSemitones: number | null;
  octave: -1 | 1 | null;
  vibrato: { rateHz: number; extentCents: number } | null;
}

export interface PhraseResult {
  id: string;
  noteIds: string[];
  evaluable: number;
  ok: number;
  okShare: number | null;
  medianSustainCents: number | null;
  entryDeltaMs: number | null;
  /** Robust slope of onset deltas over time, ms per second. Negative = rushing. */
  timingTrendMsPerS: number | null;
}

export interface ExtraVoicing {
  fromSeconds: number;
  toSeconds: number;
  medianMidi: number;
}

export interface TakeSummary {
  notes: number;
  evaluable: number;
  evaluableShare: number;
  ok: number;
  note: number;
  toWork: number;
  uncertain: number;
  missed: number;
  showAggregate: boolean;
  okShare: number | null;
  medianAbsSustainCents: number | null;
  medianSustainCents: number | null;
  onsetMedianMs: number | null;
  onsetSpreadMs: number | null;
  entryMedianMs: number | null;
  noiseFloorDb: number;
  voicedShare: number;
  calibrated: boolean;
  /**
   * Held-note pitch bands over evaluable notes (in tune / acceptable / to fix / off). Notes
   * sung on a neighbouring note count as off. Absent in takes analysed before 2026-11-11.
   */
  bands?: { inTune: number; acceptable: number; toFix: number; off: number };
  /**
   * A rhythm part: only the timing of the hits was judged; without calibration, against the
   * take's own median offset.
   */
  rhythm?: boolean;
}

export interface TakeReport {
  notes: NoteResult[];
  phrases: PhraseResult[];
  extras: ExtraVoicing[];
  summary: TakeSummary;
  thresholds: Thresholds;
  hopSeconds: number;
}

export interface AnalysisInput {
  frames: readonly ObsFrame[];
  notes: readonly TargetNote[];
  phrases: readonly PhraseDef[];
  range: { fromSeconds: number; toSeconds: number };
  thresholds: Thresholds;
  calibrated: boolean;
  tuningA4Hz?: number;
  noiseFloorDb?: number;
}

function lowerBound(frames: readonly ObsFrame[], t: number): number {
  let lo = 0;
  let hi = frames.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid]!.t < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function nearestPitchDistance(midi: number, pitches: readonly number[]): number {
  let best = Infinity;
  for (const p of pitches) best = Math.min(best, Math.abs(midi - p));
  return best;
}

export function analyzeTake(input: AnalysisInput): TakeReport {
  const th = input.thresholds;
  const a4 = input.tuningA4Hz ?? 440;
  const frames = input.frames;
  const n = frames.length;
  const diffs: number[] = [];
  for (let i = 1; i < Math.min(n, 200); i++) diffs.push(frames[i]!.t - frames[i - 1]!.t);
  const hop = diffs.length ? median(diffs) : 0.005;
  const noise = input.noiseFloorDb ?? estimateNoiseFloor(frames);
  const voiced = new Uint8Array(n);
  const midi = new Float64Array(n);
  let voicedCount = 0;
  for (let i = 0; i < n; i++) {
    const f = frames[i]!;
    const v =
      f.f0Hz !== null &&
      f.confidence >= th.voicedConfidence &&
      f.rmsDb >= noise + th.voicedAboveNoiseDb;
    voiced[i] = v ? 1 : 0;
    midi[i] = f.f0Hz ? hzToMidi(f.f0Hz, a4) : NaN;
    if (v) voicedCount++;
  }
  const voicedShare = n ? voicedCount / n : 0;
  const gapFrames = Math.max(1, Math.round(0.012 / hop));
  const minRunFrames = Math.max(2, Math.round(th.minVoicedRunS / hop));

  const runLengthFrom = (i: number, end: number): number => {
    let j = i;
    let lastVoiced = i;
    while (j < end) {
      if (voiced[j]) lastVoiced = j;
      else if (j - lastVoiced > gapFrames) break;
      j++;
    }
    return lastVoiced - i + 1;
  };

  const notes = input.notes.filter((x) => !x.flags.includes("grace"));
  const results: NoteResult[] = [];

  for (let k = 0; k < notes.length; k++) {
    const note = notes[k]!;
    const prev = k > 0 ? notes[k - 1]! : null;
    const next = k + 1 < notes.length ? notes[k + 1]! : null;
    const s = note.startSeconds;
    const e = note.endSeconds;
    const dur = e - s;
    const short = dur < th.shortNoteS;
    const gliss = note.flags.includes("glissandoIn");
    let lower = s - th.searchBeforeS;
    if (prev)
      lower = Math.max(
        lower,
        prev.startSeconds + Math.min(0.1, (prev.endSeconds - prev.startSeconds) / 2),
      );
    let upper = e + th.searchAfterS;
    if (next) upper = Math.min(upper, Math.max(e, next.startSeconds));
    const legato = prev !== null && prev.endSeconds >= s - 0.02;
    const prevDiffers =
      prev !== null &&
      Math.min(...note.pitches.map((p) => nearestPitchDistance(p, prev.pitches))) >= 0.5;
    const nextDiffers =
      next !== null &&
      Math.min(...note.pitches.map((p) => nearestPitchDistance(p, next.pitches))) >= 0.5;
    const i0 = lowerBound(frames, lower);
    const i1 = lowerBound(frames, upper);
    const closerToThis = (i: number, other: TargetNote | null): boolean =>
      other === null ||
      nearestPitchDistance(midi[i]!, note.pitches) < nearestPitchDistance(midi[i]!, other.pitches);

    // --- Voiced onset (04 §2) ---
    let onIdx = -1;
    let onsetClear = true;
    if (legato && !prevDiffers) {
      // Repeated pitch tied by legato: look for a voicing gap around the expected onset.
      const gs = lowerBound(frames, s - th.searchBeforeS);
      const ge = lowerBound(frames, s + Math.min(0.15, dur / 2));
      let gapEnd = -1;
      let unv = 0;
      for (let i = gs; i < ge; i++) {
        if (!voiced[i]) unv++;
        else {
          if (unv >= 2) gapEnd = i;
          unv = 0;
        }
      }
      if (gapEnd >= 0 && runLengthFrom(gapEnd, i1) >= minRunFrames) onIdx = gapEnd;
      else {
        onsetClear = false;
        for (let i = lowerBound(frames, s); i < i1; i++) {
          if (voiced[i]) {
            onIdx = i;
            break;
          }
        }
      }
    } else {
      for (let i = i0; i < i1; i++) {
        if (!voiced[i]) continue;
        if (prevDiffers && !closerToThis(i, prev)) continue;
        const startsRun = i === 0 || !voiced[i - 1] || (prevDiffers && !closerToThis(i - 1, prev));
        if (!startsRun) continue;
        if (runLengthFrom(i, i1) < minRunFrames) continue;
        onIdx = i;
        break;
      }
    }

    // --- Voiced end ---
    let offIdx = -1;
    if (onIdx >= 0) {
      let last = onIdx;
      for (let j = onIdx; j < i1; j++) {
        if (voiced[j]) {
          if (nextDiffers && frames[j]!.t > e - 0.05 && !closerToThis(j, next)) break;
          last = j;
        } else if (j - last > gapFrames * 3) break;
      }
      offIdx = last;
    }

    // --- Frames of this note ---
    const idx: number[] = [];
    if (onIdx >= 0) for (let i = onIdx; i <= offIdx; i++) if (voiced[i]) idx.push(i);
    let covered = 0;
    for (const i of idx) if (frames[i]!.t >= s && frames[i]!.t <= e) covered++;
    const coverage = Math.min(1, (covered * hop) / Math.max(dur, hop));
    const allInWindow: number[] = [];
    for (let i = lowerBound(frames, s); i < lowerBound(frames, e); i++) allInWindow.push(i);
    const meanConfidence = idx.length ? mean(idx.map((i) => frames[i]!.confidence)) : 0;

    // --- Vowel onset (04 §2): a voiced consonant (m, n, l, v, z, j…) sounds first, quieter and
    // usually lower. Choirs place it before the beat and the vowel on the beat, so the attack,
    // convergence and timing are judged from the vowel: the first frame within vowelLevelDb of
    // the note's level, at most consonantMaxS after the first voiced frame.
    let vowelIdx = onIdx;
    if (onIdx >= 0 && idx.length >= 4) {
      const levels = idx.map((i) => frames[i]!.rmsDb).sort((a, b) => a - b);
      const ref = levels[Math.floor(levels.length * 0.75)]!;
      const tFirst = frames[onIdx]!.t;
      for (const i of idx) {
        vowelIdx = i;
        if (frames[i]!.t >= tFirst + th.consonantMaxS) break;
        if (frames[i]!.rmsDb >= ref - th.vowelLevelDb) break;
      }
    }
    const clippedShare = allInWindow.length
      ? allInWindow.filter((i) => frames[i]!.clipped).length / allInWindow.length
      : 0;

    // --- Target choice (divisi, D4) ---
    let target = note.pitches[0]!;
    if (note.pitches.length > 1 && idx.length) {
      let best = Infinity;
      for (const p of note.pitches) {
        const m = Math.abs(median(idx.map((i) => midi[i]! - p)));
        if (m < best) {
          best = m;
          target = p;
        }
      }
    }
    const divisiLine =
      note.pitches.length > 1 ? (target === Math.max(...note.pitches) ? "upper" : "lower") : null;
    const cents = (i: number): number => (midi[i]! - target) * 100;

    const r: NoteResult = {
      noteId: note.id,
      status: "uncertain",
      reasons: [],
      window: {
        fromSeconds: onIdx >= 0 ? frames[onIdx]!.t : s,
        toSeconds: offIdx >= 0 ? frames[offIdx]!.t : e,
      },
      resolutionMs: Math.round(hop * 1000 * 10) / 10,
      coverage,
      meanConfidence,
      targetMidi: target,
      divisiLine,
      onsetSeconds: vowelIdx >= 0 ? frames[vowelIdx]!.t : null,
      onsetClear: onIdx >= 0 && onsetClear,
      onsetDeltaMs: null,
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
    if (short) r.reasons.push("shortNote");
    if (gliss) r.reasons.push("glissando");

    if (onIdx < 0 || coverage < th.missedCoverage) {
      if (voicedShare > 0.05 && clippedShare < 0.2) {
        r.status = "missed";
      } else {
        r.status = "uncertain";
        r.reasons.push("noSignal");
      }
      results.push(r);
      continue;
    }

    r.onsetDeltaMs = r.onsetClear ? (frames[vowelIdx]!.t - s) * 1000 : null;
    r.releaseDeltaMs = (frames[offIdx]!.t - e) * 1000;
    const allCents = idx.map(cents);
    const noteMedian = median(allCents);

    // --- Octave (detector safeguard) ---
    const octaveDist = Math.abs(Math.abs(noteMedian) - 1200);
    if (octaveDist <= th.octaveSnapCents) {
      const durS = idx.length * hop;
      if (meanConfidence >= th.octaveMinConfidence && durS >= th.octaveMinDurationS) {
        r.octave = noteMedian > 0 ? 1 : -1;
        r.reasons.push("octave");
        r.status = "toWork";
      } else {
        r.reasons.push("octaveSuspect");
        r.status = "uncertain";
      }
      r.sustainMedianCents = noteMedian;
      results.push(r);
      continue;
    }

    if (short) {
      // Presence and pitch only, from the central half of the written note: in fast passages
      // the edges are the legato transitions from and to the neighbouring notes.
      const mid = idx.filter(
        (i) => frames[i]!.t >= s + 0.25 * dur && frames[i]!.t <= e - 0.25 * dur,
      );
      const shortMedian = mid.length >= 3 ? median(mid.map(cents)) : noteMedian;
      r.sustainMedianCents = shortMedian;
      const a = Math.abs(shortMedian);
      finishStatus(r, th, coverage, meanConfidence, clippedShare, input.calibrated, {
        sustainSeverity:
          a <= th.sustainAcceptableCents * 1.5 ? 0 : a <= th.sustainClearCents * 1.5 ? 1 : 2,
        settleSeverity: 0,
      });
      results.push(r);
      continue;
    }

    // --- Attack ---
    const tOn = frames[vowelIdx]!.t;
    if (!gliss) {
      const att = idx
        .filter((i) => frames[i]!.t >= tOn && frames[i]!.t <= tOn + th.attackWindowS)
        .map(cents);
      if (att.length) {
        const a = median(att);
        r.attackCents = a;
        r.attackDirection =
          Math.abs(a) <= th.attackOnTargetCents ? "on" : a < 0 ? "below" : "above";
      }
    }

    // --- Vibrato detection on the note body (04 §3) ---
    const bodyStart = tOn + 0.3 * dur;
    const bodyEnd = s + 0.85 * dur;
    const body = idx.filter((i) => frames[i]!.t >= bodyStart && frames[i]!.t <= bodyEnd);
    let smooth: (i: number) => number = cents;
    if (body.length * hop >= 0.35) {
      const vib = detectVibrato(
        body.map((i) => frames[i]!.t),
        body.map(cents),
      );
      if (vib) {
        r.vibrato = vib;
        r.reasons.push("vibrato");
        const half = 0.5 / vib.rateHz;
        smooth = (i: number) => {
          const t = frames[i]!.t;
          const a = lowerBound(frames, t - half);
          const b = lowerBound(frames, t + half);
          const vals: number[] = [];
          for (let j = a; j < b; j++) if (voiced[j]) vals.push(cents(j));
          return vals.length ? mean(vals) : cents(i);
        };
      }
    }

    // --- Convergence ---
    let convT: number | null = null;
    let settleOkS = th.convergenceOkS;
    if (!gliss) {
      const tol = th.convergenceToleranceCents;
      for (let a = 0; a < idx.length; a++) {
        if (frames[idx[a]!]!.t < tOn) continue;
        if (Math.abs(smooth(idx[a]!)) > tol) continue;
        const t0 = frames[idx[a]!]!.t;
        let holds = true;
        let b = a;
        while (b < idx.length && frames[idx[b]!]!.t <= t0 + th.convergenceHoldS) {
          if (Math.abs(smooth(idx[b]!)) > tol) {
            holds = false;
            break;
          }
          b++;
        }
        const reached =
          b < idx.length || frames[idx[idx.length - 1]!]!.t - t0 >= th.convergenceHoldS * 0.75;
        if (holds && reached) {
          convT = t0;
          break;
        }
      }
      r.converged = convT !== null;
      r.convergenceMs = convT !== null ? (convT - tOn) * 1000 : null;
      // Legato from a different previous note, arriving from its side: the slide itself takes
      // time (portamento), ~30 ms more per semitone of interval.
      let okS = th.convergenceOkS;
      if (legato && prevDiffers && prev && r.attackCents !== null) {
        const interval =
          target -
          prev.pitches.reduce((a, p) => (Math.abs(p - target) < Math.abs(a - target) ? p : a));
        if (interval !== 0 && Math.sign(interval) === -Math.sign(r.attackCents))
          okS += th.legatoSlideSPerSemitone * Math.abs(interval);
      }
      settleOkS = okS;
      if (convT === null) r.reasons.push("notSettled");
      else if (r.convergenceMs! > okS * 1000) r.reasons.push("slowSettle");
      // An attack off the note is only a finding when it lingers: a scoop or a legato
      // transition from the previous note, corrected within the allowance, is normal singing.
      const lingers = convT === null || r.convergenceMs! > okS * 1000;
      if (lingers && r.attackDirection === "below") r.reasons.push("attackBelow");
      if (lingers && r.attackDirection === "above") r.reasons.push("attackAbove");
    }

    // --- Sustain ---
    const susStart = convT ?? tOn + 0.3 * dur;
    let sus = idx.filter((i) => frames[i]!.t >= susStart && frames[i]!.t <= bodyEnd);
    if (sus.length < 3) sus = idx.filter((i) => frames[i]!.t >= tOn + Math.min(0.05, dur / 3));
    if (sus.length < 3) sus = idx;
    const susCents = sus.map(cents);
    // With vibrato, the perceived pitch is the centre of each cycle (cycle mean), not the median
    // of raw frames, which leans towards where an asymmetric vibrato dwells.
    const susMed = r.vibrato ? median(sus.map(smooth)) : median(susCents);
    r.sustainMedianCents = susMed;
    r.sustainSpreadCents = r.vibrato ? robustSpread(sus.map(smooth)) : robustSpread(susCents);
    const aS = Math.abs(susMed);
    if (aS > th.sustainClearCents)
      r.reasons.push(susMed < 0 ? "sustainFlatClear" : "sustainSharpClear");
    else if (aS > th.sustainAcceptableCents)
      r.reasons.push(susMed < 0 ? "sustainFlat" : "sustainSharp");
    else if (aS > th.sustainInTuneCents)
      r.reasons.push(susMed < 0 ? "sustainFlatSlight" : "sustainSharpSlight");
    if (!r.vibrato && r.sustainSpreadCents > 35) r.reasons.push("unstable");

    // --- Drift ---
    const susDur = sus.length ? frames[sus[sus.length - 1]!]!.t - frames[sus[0]!]!.t : 0;
    if (susDur >= th.driftMinSustainS) {
      const slope = theilSenSlope(
        sus.map((i) => frames[i]!.t),
        sus.map(smooth),
      );
      r.driftTotalCents = slope * susDur;
      if (Math.abs(r.driftTotalCents) > th.driftReportCents)
        r.reasons.push(r.driftTotalCents < 0 ? "driftDown" : "driftUp");
    }

    // --- Neighbouring note ---
    if (Math.abs(susMed) >= th.neighbourMinCents) {
      const semis = Math.round(susMed / 100);
      if (
        semis !== 0 &&
        Math.abs(susMed - semis * 100) <= th.neighbourSnapCents &&
        (r.sustainSpreadCents ?? 99) < th.neighbourMaxSpreadCents
      ) {
        r.neighbourSemitones = semis;
        r.reasons.push("neighbour");
      }
    }

    // --- Release ---
    if (r.releaseDeltaMs !== null) {
      if (r.releaseDeltaMs < -th.earlyReleaseMs && dur >= th.earlyReleaseMinNoteS)
        r.reasons.push("earlyRelease");
      const restAfter = !next || next.startSeconds - e > 0.15;
      if (r.releaseDeltaMs > th.heldIntoRestMs && restAfter) r.reasons.push("heldIntoRest");
    }

    // --- Timing ---
    if (r.onsetDeltaMs !== null && input.calibrated) {
      const d = r.onsetDeltaMs;
      if (Math.abs(d) > th.onsetClearMs) r.reasons.push(d < 0 ? "earlyClear" : "lateClear");
      else if (Math.abs(d) > th.onsetInTimeMs) r.reasons.push(d < 0 ? "early" : "late");
    }

    // Held steadily off the target: the sustain band says how far; "not settled" is kept for
    // notes that keep moving (otherwise a steady +40 cent note would be penalised twice).
    const steadyOff =
      r.converged === false &&
      r.sustainSpreadCents !== null &&
      r.sustainSpreadCents <= th.convergenceToleranceCents;
    if (steadyOff) r.reasons = r.reasons.filter((x) => x !== "notSettled");
    const settleSeverity =
      gliss || r.converged === null || steadyOff
        ? 0
        : !r.converged
          ? 2
          : r.convergenceMs! > settleOkS * 2500
            ? 2
            : r.convergenceMs! > settleOkS * 1000 && r.attackDirection !== "on"
              ? 1
              : 0;
    finishStatus(r, th, coverage, meanConfidence, clippedShare, input.calibrated, {
      sustainSeverity: aS <= th.sustainAcceptableCents ? 0 : aS <= th.sustainClearCents ? 1 : 2,
      settleSeverity,
    });
    results.push(r);
  }

  // --- Extra voicing during rests ---
  const extras: ExtraVoicing[] = [];
  const covered = (t: number): boolean =>
    notes.some((x) => t >= x.startSeconds - 0.1 && t <= x.endSeconds + 0.25);
  let runStart = -1;
  const ra = lowerBound(frames, input.range.fromSeconds);
  const rb = lowerBound(frames, input.range.toSeconds);
  for (let i = ra; i <= rb; i++) {
    const inRest = i < rb && voiced[i] && !covered(frames[i]!.t);
    if (inRest && runStart < 0) runStart = i;
    if (!inRest && runStart >= 0) {
      const from = frames[runStart]!.t;
      const to = frames[i - 1]!.t;
      if (to - from >= th.extraMinDurationS) {
        const ms: number[] = [];
        for (let j = runStart; j < i; j++) if (voiced[j]) ms.push(midi[j]!);
        extras.push({ fromSeconds: from, toSeconds: to, medianMidi: median(ms) });
      }
      runStart = -1;
    }
  }

  // --- Phrases ---
  const byId = new Map(results.map((x) => [x.noteId, x]));
  const noteById = new Map(notes.map((x) => [x.id, x]));
  const phrases: PhraseResult[] = [];
  for (const p of input.phrases) {
    const rs = p.noteIds.map((id) => byId.get(id)).filter((x): x is NoteResult => !!x);
    if (!rs.length) continue;
    const ev = rs.filter(isEvaluable);
    const ok = ev.filter((x) => x.status === "ok").length;
    const sus = ev.map((x) => x.sustainMedianCents).filter((x): x is number => x !== null);
    const first = rs[0]!;
    const timed = rs.filter((x) => x.onsetDeltaMs !== null);
    let trend: number | null = null;
    if (input.calibrated && timed.length >= 5) {
      trend = theilSenSlope(
        timed.map((x) => noteById.get(x.noteId)!.startSeconds),
        timed.map((x) => x.onsetDeltaMs!),
      );
    }
    phrases.push({
      id: p.id,
      noteIds: rs.map((x) => x.noteId),
      evaluable: ev.length,
      ok,
      okShare: ev.length ? ok / ev.length : null,
      medianSustainCents: sus.length ? median(sus) : null,
      entryDeltaMs: input.calibrated ? first.onsetDeltaMs : null,
      timingTrendMsPerS: trend,
    });
  }

  // --- Summary ---
  const ev = results.filter(isEvaluable);
  const count = (s: NoteStatus) => results.filter((x) => x.status === s).length;
  const sus = ev.map((x) => x.sustainMedianCents).filter((x): x is number => x !== null);
  const onsets = input.calibrated
    ? results.map((x) => x.onsetDeltaMs).filter((x): x is number => x !== null)
    : [];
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
    medianAbsSustainCents: sus.length ? median(sus.map(Math.abs)) : null,
    medianSustainCents: sus.length ? median(sus) : null,
    onsetMedianMs: onsets.length ? median(onsets) : null,
    onsetSpreadMs: onsets.length >= 3 ? robustSpread(onsets) : null,
    entryMedianMs: entries.length ? median(entries) : null,
    noiseFloorDb: noise,
    voicedShare,
    calibrated: input.calibrated,
    bands: { inTune: 0, acceptable: 0, toFix: 0, off: 0 },
  };
  for (const x of ev) {
    if (x.sustainMedianCents === null) continue;
    const a = Math.abs(x.sustainMedianCents);
    const b = summary.bands!;
    if (x.neighbourSemitones !== null || a > th.sustainClearCents) b.off++;
    else if (a > th.sustainAcceptableCents) b.toFix++;
    else if (a > th.sustainInTuneCents) b.acceptable++;
    else b.inTune++;
  }
  return { notes: results, phrases, extras, summary, thresholds: th, hopSeconds: hop };
}

/**
 * Noise floor from frames without a confident pitch (breaths, rests, room noise).
 * A take sung without any pause has almost no such frames: fall back to a quiet default
 * rather than mistaking the voice itself for noise.
 */
export function estimateNoiseFloor(frames: readonly ObsFrame[]): number {
  const quiet = frames
    .filter((f) => (f.f0Hz === null || f.confidence < 0.3) && Number.isFinite(f.rmsDb))
    .map((f) => f.rmsDb);
  if (quiet.length < Math.max(20, frames.length * 0.05)) return -70;
  return Math.max(-90, Math.min(-30, percentile(quiet, 0.5)));
}

export function isEvaluable(r: NoteResult): boolean {
  return r.status !== "uncertain";
}

function finishStatus(
  r: NoteResult,
  th: Thresholds,
  coverage: number,
  meanConfidence: number,
  clippedShare: number,
  calibrated: boolean,
  sev: { sustainSeverity: number; settleSeverity: number },
): void {
  if (clippedShare > 0.2) {
    r.status = "uncertain";
    r.reasons.push("clipping");
    return;
  }
  if (coverage < th.uncertainCoverage) {
    r.status = "uncertain";
    r.reasons.push("lowCoverage");
    return;
  }
  if (meanConfidence < th.reportConfidence) {
    r.status = "uncertain";
    r.reasons.push("lowConfidence");
    return;
  }
  const timingClear =
    calibrated && (r.reasons.includes("earlyClear") || r.reasons.includes("lateClear"));
  const timingSlight = calibrated && (r.reasons.includes("early") || r.reasons.includes("late"));
  if (
    sev.sustainSeverity === 2 ||
    sev.settleSeverity === 2 ||
    r.neighbourSemitones !== null ||
    timingClear
  ) {
    r.status = "toWork";
  } else if (sev.sustainSeverity === 0 && sev.settleSeverity === 0 && !timingSlight) {
    r.status = "ok";
  } else {
    r.status = "note";
  }
}

/** Detects periodic pitch modulation at 4–8 Hz with 20–150 cents extent and ≥ 2 cycles. */
export function detectVibrato(
  ts: number[],
  cs: number[],
): { rateHz: number; extentCents: number } | null {
  if (ts.length < 10) return null;
  const slope = theilSenSlope(ts, cs, 40);
  const c0 = median(cs.map((c, i) => c - slope * ts[i]!));
  const res = cs.map((c, i) => c - slope * ts[i]! - c0);
  // Light smoothing to avoid counting detector noise as crossings.
  const sm = res.map((_, i) => mean(res.slice(Math.max(0, i - 1), i + 2)));
  let crossings = 0;
  for (let i = 1; i < sm.length; i++) if (sm[i - 1]! < 0 !== sm[i]! < 0) crossings++;
  const dur = ts[ts.length - 1]! - ts[0]!;
  if (dur <= 0) return null;
  const rate = crossings / 2 / dur;
  const rmsRes = Math.sqrt(mean(sm.map((v) => v * v)));
  const extent = Math.SQRT2 * rmsRes;
  if (rate >= 4 && rate <= 8 && extent >= 20 && extent <= 150 && rate * dur >= 2) {
    return { rateHz: rate, extentCents: extent };
  }
  return null;
}
