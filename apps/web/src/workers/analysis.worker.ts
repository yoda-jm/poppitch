/// <reference lib="webworker" />
import {
  HarmonicDetector,
  analyzeTake,
  hzToMidi,
  perfTimeAt,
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
        c: req.firstFrame / sr + f.t,
        f0: f.f0Hz,
        conf: f.confidence,
        db: f.rmsDb,
        clipped,
      });
    }
    if ((i / chunk) % 20 === 0) post({ type: "progress", done: i / req.pcm.length });
  }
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
    const report = analyzeTake({
      frames,
      notes,
      phrases,
      range: { fromSeconds: from, toSeconds: to },
      thresholds: req.thresholds,
      calibrated: req.calibrated,
      tuningA4Hz: req.tuningA4Hz,
      ...(req.noiseFloorDb !== null ? { noiseFloorDb: req.noiseFloorDb } : {}),
    });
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
    results.push({ segmentId: seg.id, from, to, report, trace });
  });
  return results;
}
