import { describe, expect, it } from "vitest";
import { despike } from "../src/pitch/despike";
import type { PitchFrame } from "../src/pitch/types";

const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);
const hop = 1 / 240;
function frames(midiAt: (t: number) => number | null, dur = 1): PitchFrame[] {
  const out: PitchFrame[] = [];
  for (let t = 0; t < dur; t += hop) {
    const m = midiAt(t);
    out.push({ t, f0Hz: m === null ? null : hz(m), confidence: m === null ? 0 : 0.8, rmsDb: -20 });
  }
  return out;
}
const voiced = (f: PitchFrame[]) => f.filter((x) => x.f0Hz !== null && x.confidence >= 0.35);

describe("despike", () => {
  it("removes brief octave flips (hot input) and keeps the note", () => {
    // 57 with 4-frame (17 ms) and 8-frame (33 ms) jumps to the octave
    const f = frames((t) =>
      (t > 0.3 && t < 0.3 + 4 * hop) || (t > 0.6 && t < 0.6 + 8 * hop) ? 69 : 57,
    );
    const out = voiced(despike(f));
    expect(out.every((x) => Math.abs(12 * Math.log2(x.f0Hz! / hz(57))) < 0.5)).toBe(true);
    expect(out.length).toBeGreaterThan(f.length - 14);
  });
  it("keeps a real interval, on both sides of the jump", () => {
    const f = frames((t) => (t < 0.5 ? 57 : 64));
    expect(voiced(despike(f)).length).toBe(f.length);
  });
  it("keeps a short sung note between rests", () => {
    const f = frames((t) => (t > 0.4 && t < 0.46 ? 64 : t > 0.2 && t < 0.35 ? 57 : null));
    expect(voiced(despike(f)).length).toBe(voiced(f).length);
  });
});
