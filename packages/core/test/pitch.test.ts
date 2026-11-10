import { describe, expect, it } from "vitest";
import { HarmonicDetector } from "../src/pitch/harmonic";
import { YinDetector } from "../src/pitch/yin";
import { detectAll, rangeForPart } from "../src/pitch/types";
import { renderVoice } from "../src/synth";
import { centsBetween, midiToHz } from "../src/music";
import { median } from "../src/stats";

const SRS = [44100, 48000];
const CASES = [
  { name: "E2 bass, strong 2nd harmonic", midi: 40, h2: 2.5, range: { minMidi: 40, maxMidi: 59 } },
  { name: "A2", midi: 45, h2: 1.5, range: { minMidi: 40, maxMidi: 59 } },
  { name: "A3 = 220 Hz", midi: 57, h2: 1, range: { minMidi: 48, maxMidi: 67 } },
  { name: "A4", midi: 69, h2: 1, range: { minMidi: 58, maxMidi: 78 } },
  { name: "E5 soprano", midi: 76, h2: 1, range: { minMidi: 58, maxMidi: 78 } },
];

for (const sr of SRS) {
  for (const make of [
    (o: { sampleRate: number; minHz: number; maxHz: number }) => new HarmonicDetector(o),
    (o: { sampleRate: number; minHz: number; maxHz: number }) => new YinDetector(o),
  ]) {
    describe(`${make({ sampleRate: sr, minHz: 60, maxHz: 1000 }).name} @ ${sr}`, () => {
      for (const c of CASES) {
        it(`${c.name}: within ±5 cents, no octave error`, () => {
          const x = renderVoice({
            sampleRate: sr,
            duration: 1.2,
            segments: [{ start: 0.1, end: 1.1, midi: () => c.midi }],
            secondHarmonicGain: c.h2,
          });
          const det = make({ sampleRate: sr, ...rangeForPart(c.range) });
          const frames = detectAll(det, x).filter((f) => f.t > 0.3 && f.t < 0.9);
          const voiced = frames.filter((f) => f.f0Hz !== null && f.confidence > 0.5);
          expect(voiced.length / frames.length).toBeGreaterThan(0.9);
          const cents = voiced.map((f) => centsBetween(f.f0Hz!, midiToHz(c.midi)));
          expect(Math.abs(median(cents))).toBeLessThan(5);
          expect(cents.filter((v) => Math.abs(v) > 600).length).toBe(0);
        });
      }
      it("silence yields no confident pitch", () => {
        const det = make({ sampleRate: sr, minHz: 60, maxHz: 1000 });
        const frames = detectAll(det, new Float32Array(sr));
        expect(frames.filter((f) => f.f0Hz !== null && f.confidence > 0.5).length).toBe(0);
      });
    });
  }
}
