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

// Regression (2026-11-11): from E5 up, ghost tones at a submultiple of the note won (Performous'
// 300 Hz preference and harmonics grouped under a fundamental that is not there).
describe("harmonic: high soprano notes, plain and with vibrato", () => {
  for (const sr of SRS)
    for (const midi of [76, 77, 79, 81, 84])
      for (const vib of [0, 0.5, 0.8])
        for (const tilt of [1.1, 2.2])
          it(`${sr} Hz, midi ${midi}, vibrato ±${vib * 100} c, tilt ${tilt}`, () => {
            const x = renderVoice({
              sampleRate: sr,
              duration: 1.6,
              tilt,
              noise: 0.001,
              segments: [
                {
                  start: 0,
                  end: 1.6,
                  midi: (t) => midi + vib * Math.sin(2 * Math.PI * 5.5 * t),
                  amp: 0.3,
                },
              ],
            });
            const det = new HarmonicDetector({
              sampleRate: sr,
              ...rangeForPart({ minMidi: 58, maxMidi: 79 }),
            });
            const frames = detectAll(det, x).filter((f) => f.t > 0.2 && f.t < 1.4);
            const cents = frames
              .filter((f) => f.f0Hz !== null)
              .map((f) => centsBetween(f.f0Hz!, midiToHz(midi)));
            expect(cents.length / frames.length).toBeGreaterThan(0.95);
            expect(cents.filter((v) => Math.abs(v) > 300).length).toBe(0);
            // With vibrato, the raw median over a non-integer number of cycles is a few cents off.
            expect(Math.abs(median(cents))).toBeLessThan(vib ? 10 : 5);
          });
});
