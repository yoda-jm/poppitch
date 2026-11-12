import { describe, expect, it } from "vitest";
import { hzToMidi } from "../src/music";
import { HarmonicDetector } from "../src/pitch/harmonic";
import { median } from "../src/stats";
import { timeStretch } from "../src/stretch";
import { renderVoice } from "../src/synth";

const SR = 44100;

/** Notes of 0.4 s separated by 0.2 s of silence, rising by a third. */
function phrase() {
  const starts = [0.3, 0.9, 1.5, 2.1];
  const midis = [60, 64, 67, 72];
  const x = renderVoice({
    sampleRate: SR,
    duration: 2.8,
    segments: starts.map((s, i) => ({ start: s, end: s + 0.4, midi: () => midis[i]! })),
    harmonics: 10,
  });
  return { x, starts, midis };
}

function onsets(x: Float32Array): number[] {
  const hop = Math.round(SR * 0.002);
  const out: number[] = [];
  let on = false;
  for (let i = 0; i + hop < x.length; i += hop) {
    let e = 0;
    for (let j = i; j < i + hop; j++) e = Math.max(e, Math.abs(x[j]!));
    if (!on && e > 0.05) {
      out.push(i / SR);
      on = true;
    } else if (on && e < 0.01) on = false;
  }
  return out;
}

function pitchAt(x: Float32Array, from: number, to: number): number {
  const det = new HarmonicDetector({ sampleRate: SR, minHz: 80, maxHz: 1100 });
  const frames = det.process(x.subarray(Math.round(from * SR), Math.round(to * SR)));
  return median(frames.filter((f) => f.f0Hz !== null).map((f) => hzToMidi(f.f0Hz!)));
}

describe("timeStretch", () => {
  for (const rate of [0.5, 0.6, 0.8, 0.9, 1.25]) {
    it(`plays at ${rate * 100} % without changing pitch or misplacing onsets`, () => {
      const { x, starts, midis } = phrase();
      const factor = 1 / rate;
      const y = timeStretch(x, SR, factor);
      expect(y.length).toBe(Math.round(x.length * factor));
      const got = onsets(y);
      expect(got).toHaveLength(starts.length);
      starts.forEach((s, i) => {
        // Onsets land where expected, within the 8 ms search tolerance plus the ramp.
        expect(Math.abs(got[i]! - s * factor)).toBeLessThan(0.015);
        const mid = s * factor + 0.2 * factor;
        const p = pitchAt(y, mid - 0.1, mid + 0.1);
        expect(Math.abs(p - midis[i]!) * 100).toBeLessThan(5);
      });
    });
  }

  it("keeps a sustained tone's level steady (no window ripple)", () => {
    const x = renderVoice({
      sampleRate: SR,
      duration: 1,
      segments: [{ start: 0, end: 1, midi: () => 69 }],
    });
    const y = timeStretch(x, SR, 1 / 0.7);
    const rms = (a: Float32Array) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
    const blocks: number[] = [];
    for (let t = 0.1; t < 1.3; t += 0.05)
      blocks.push(rms(y.subarray(Math.round(t * SR), Math.round((t + 0.05) * SR))));
    const ref = rms(x.subarray(Math.round(0.1 * SR), Math.round(0.9 * SR)));
    for (const b of blocks) expect(Math.abs(b / ref - 1)).toBeLessThan(0.1);
  });
});
