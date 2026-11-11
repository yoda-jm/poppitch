/// <reference lib="webworker" />
import { HarmonicDetector } from "@poppitch/core";
import type { LiveFrame, PitchIn, PitchOut } from "./protocol";

let det: HarmonicDetector | null = null;
let sr = 48000;
let base = -1; // frame index of the first sample fed to the detector
let expected = -1;

self.onmessage = (e: MessageEvent<PitchIn>) => {
  const m = e.data;
  if (m.type === "config") {
    sr = m.sampleRate;
    det = new HarmonicDetector({ sampleRate: sr, minHz: m.minHz, maxHz: m.maxHz });
    base = -1;
    return;
  }
  if (!det) return;
  if (base < 0 || m.firstFrame !== expected) {
    det.reset();
    base = m.firstFrame;
  }
  expected = m.firstFrame + m.samples.length;
  const frames = det.process(m.samples);
  if (!frames.length) return;
  const out: LiveFrame[] = frames.map((f) => ({
    c: base / sr + f.t,
    f0: f.f0Hz,
    conf: f.confidence,
    db: f.rmsDb,
  }));
  (self as unknown as Worker).postMessage({ type: "frames", frames: out } satisfies PitchOut);
};
