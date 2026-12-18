/// <reference lib="webworker" />
import {
  HarmonicDetector,
  despike,
  analyzeRhythm,
  analyzeTake,
  hzToMidi,
  perfTimeAt,
  segmentRate,
  type ObsFrame,
  type Segment,
} from "@poppitch/core";
import type { AnalyzeOut, AnalyzeRequest, SegmentAnalysis, Trace } from "./protocol";

const post = (m: AnalyzeOut) => (self as unknown as Worker).postMessage(m);

self.onmessage = (e: MessageEvent<AnalyzeRequest>) => {
  try {
    post({ type: "result", segments: analyze(e.data) });
  } catch (err) {
    post({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};

function segmentFor(segments: Segment[], c: number): Segment {
  let s = segments[0]!;
  for (const x of segments) if (x.c0 <= c + 1e-9) s = x;
  return s;
}

export function analyze(req: AnalyzeRequest): SegmentAnalysis[] {
  const sr = req.sampleRate;
  const det = new HarmonicDetector({ sampleRate: sr, minHz: req.minHz, maxHz: req.maxHz });
  const chunk = 8192;
  // A frame's level is that of its last hop, not of its centre: rhythm parts time the hits by it.
  const levelLag = req.rhythm ? (det.windowSeconds - det.hopSeconds) / 2 : 0;
  const raw: { c: number; f0: number | null; conf: number; db: number; clipped: boolean }[] = [];
  for (let i = 0; i < req.pcm.length; i += chunk) {
    const frames = det.process(req.pcm.subarray(i, Math.min(req.pcm.length, i + chunk)));
    for (const f of frames) {
      const center = Math.round(f.t * sr);
      let clipped = false;
      for (let j = Math.max(0, center - 256); j < Math.min(req.pcm.length, center + 256); j++) {
        if (Math.abs(req.pcm[j]!) >= 0.985) {
          clipped = true;
          break;
        }
      }
      raw.push({
        c: req.firstFrame / sr + f.t + levelLag,
        f0: f.f0Hz,
        conf: f.confidence,
        db: f.rmsDb,
        clipped,
      });
    }
    if ((i / chunk) % 20 === 0) post({ type: "progress", done: i / req.pcm.length });
  }
  // Brief octave/harmonic flips (hot inputs) would spike the trace and bias the note medians.
  const clean = despike(raw.map((r) => ({ t: r.c, f0Hz: r.f0, confidence: r.conf, rmsDb: r.db })));
  clean.forEach((f, i) => {
    raw[i]!.f0 = f.f0Hz;
    raw[i]!.conf = f.confidence;
  });
  const results: SegmentAnalysis[] = [];
  req.segments.forEach((seg, k) => {
    const nextC0 = req.segments[k + 1]?.c0 ?? Infinity;
    const from = seg.p0;
    const to = k + 1 < req.segments.length ? perfTimeAt(seg, nextC0) : req.rangeEnd;
    const frames: ObsFrame[] = [];
    for (const r of raw) {
      // The sound captured at r.c was sung against what was heard at r.c − latency.
      const heard = r.c - req.latencySeconds;
      if (segmentFor(req.segments, heard) !== seg) continue;
      const p = perfTimeAt(seg, heard);
      if (p < from - 1 || p > to + 0.5) continue;
      frames.push({ t: p, f0Hz: r.f0, confidence: r.conf, rmsDb: r.db, clipped: r.clipped });
    }
    frames.sort((a, b) => a.t - b.t);
    const notes = req.notes.filter((n) => n.endSeconds > from + 0.02 && n.startSeconds < to - 0.02);
    const ids = new Set(notes.map((n) => n.id));
    const phrases = req.phrases
      .map((p) => ({ id: p.id, noteIds: p.noteIds.filter((id) => ids.has(id)) }))
      .filter((p) => p.noteIds.length);
    // Slowed playback: analyse in the singer's real time (durations in real ms, vibrato in
    // real Hz, thresholds unchanged), anchored at the segment start, then map positions back.
    const rate = segmentRate(seg);
    const real = (p: number) => from + (p - from) / rate;
    const perf = (x: number) => from + (x - from) * rate;
    const raw0 = (req.rhythm ? analyzeRhythm : analyzeTake)({
      frames: rate === 1 ? frames : frames.map((f) => ({ ...f, t: real(f.t) })),
      notes:
        rate === 1
          ? notes
          : notes.map((n) => ({
              ...n,
              startSeconds: real(n.startSeconds),
              endSeconds: real(n.endSeconds),
            })),
      phrases,
      range: { fromSeconds: from, toSeconds: real(to) },
      thresholds: req.thresholds,
      calibrated: req.calibrated,
      tuningA4Hz: req.tuningA4Hz,
      ...(req.noiseFloorDb !== null ? { noiseFloorDb: req.noiseFloorDb } : {}),
    });
    const report =
      rate === 1
        ? raw0
        : {
            ...raw0,
            notes: raw0.notes.map((r) => ({
              ...r,
              window: {
                fromSeconds: perf(r.window.fromSeconds),
                toSeconds: perf(r.window.toSeconds),
              },
              onsetSeconds: r.onsetSeconds === null ? null : perf(r.onsetSeconds),
            })),
            extras: raw0.extras.map((x) => ({
              ...x,
              fromSeconds: perf(x.fromSeconds),
              toSeconds: perf(x.toSeconds),
            })),
          };
    const trace: Trace = {
      t: new Float32Array(frames.length),
      midi: new Float32Array(frames.length),
      conf: new Float32Array(frames.length),
      db: new Float32Array(frames.length),
    };
    frames.forEach((f, i) => {
      trace.t[i] = f.t;
      trace.midi[i] = f.f0Hz ? hzToMidi(f.f0Hz, req.tuningA4Hz) : NaN;
      trace.conf[i] = f.confidence;
      trace.db[i] = f.rmsDb;
    });
    results.push({ segmentId: seg.id, from, to, rate, report, trace });
  });
  return results;
}
