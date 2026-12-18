import { describe, expect, it } from "vitest";
import { analyzeRhythm, DEFAULT_THRESHOLDS, detectHits, type ObsFrame } from "../src";

const HOP = 1 / 240;

/** Level frames: quiet, with a hit decaying over 80 ms at each time. */
function frames(hits: number[], seconds = 6): ObsFrame[] {
  const out: ObsFrame[] = [];
  for (let t = 0; t < seconds; t += HOP) {
    let db = -60 + 0.5 * Math.sin(t * 37);
    for (const h of hits) if (t >= h && t < h + 0.08) db = Math.max(db, -18 - (t - h) * 200);
    out.push({ t, f0Hz: null, confidence: 0, rmsDb: db });
  }
  return out;
}

const notes = [0.5, 1, 1.5, 2, 2.5, 3].map((s, i) => ({
  id: `n${i}`,
  startSeconds: s,
  endSeconds: s + 0.2,
  pitches: [65],
  flags: [],
}));

function run(hits: number[], calibrated = true) {
  return analyzeRhythm({
    frames: frames(hits),
    notes,
    phrases: [{ id: "p0", noteIds: notes.map((n) => n.id) }],
    range: { fromSeconds: 0, toSeconds: 4 },
    thresholds: DEFAULT_THRESHOLDS,
    calibrated,
  });
}

describe("rhythm parts: the timing of each hit", () => {
  it("finds each hit within a frame or two", () => {
    const { hits } = detectHits(frames([0.5, 1.02, 1.7]));
    expect(hits).toHaveLength(3);
    hits.forEach((h, i) => expect(Math.abs(h - [0.5, 1.02, 1.7][i]!)).toBeLessThan(2 * HOP));
  });

  it("on time, a bit late, clearly early, missing", () => {
    const r = run([0.5, 1.0, 1.6, 1.8, 2.5]);
    expect(r.notes.map((n) => n.status)).toEqual(["ok", "ok", "note", "toWork", "ok", "missed"]);
    expect(r.notes[2]!.reasons).toEqual(["late"]);
    expect(r.notes[3]!.reasons).toEqual(["earlyClear"]);
    expect(Math.round(r.notes[2]!.onsetDeltaMs! / 10)).toBe(10);
    expect(r.summary.missed).toBe(1);
    expect(r.summary.medianAbsSustainCents).toBeNull();
  });

  it("without calibration, a steady delay cancels out", () => {
    const late = notes.map((n) => n.startSeconds + 0.12);
    expect(run(late, false).notes.every((n) => n.status === "ok")).toBe(true);
    expect(run(late, true).notes.every((n) => n.status === "note")).toBe(true);
  });

  it("silence: nothing to judge", () => {
    const r = run([]);
    expect(r.notes.every((n) => n.status === "uncertain")).toBe(true);
  });
});

describe("rhythm parts: hits found in real detector frames", () => {
  it("noise bursts are placed within 10 ms once the level lag is accounted for", async () => {
    const { HarmonicDetector } = await import("../src");
    const sr = 48000;
    const pcm = new Float32Array(sr * 4);
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    for (let i = 0; i < pcm.length; i++) pcm[i] = 0.001 * rnd();
    const times = [0.5, 1.0, 1.25, 1.75, 2.0, 2.6, 3.1];
    for (const h of times)
      for (let i = 0; i < sr * 0.06; i++)
        pcm[Math.round(h * sr) + i] = 0.5 * rnd() * Math.exp(-i / (sr * 0.015));
    const det = new HarmonicDetector({ sampleRate: sr, minHz: 300, maxHz: 1000 });
    const lag = (det.windowSeconds - det.hopSeconds) / 2;
    const frames = det
      .process(pcm)
      .map((f) => ({ t: f.t + lag, f0Hz: f.f0Hz, confidence: f.confidence, rmsDb: f.rmsDb }));
    const { hits } = detectHits(frames);
    expect(hits).toHaveLength(times.length);
    hits.forEach((h, i) => expect(Math.abs(h - times[i]!)).toBeLessThan(0.01));
  });
});
