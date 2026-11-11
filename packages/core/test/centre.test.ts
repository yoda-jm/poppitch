import { describe, expect, it } from "vitest";
import { centreAtEnd, centrePitches, type PitchFrameLike } from "../src/pitch/centre";

const HOP = 0.01;
function frames(dur: number, midiAt: (t: number) => number, t0 = 0): PitchFrameLike[] {
  const out: PitchFrameLike[] = [];
  for (let t = t0; t < t0 + dur; t += HOP) out.push({ t, midi: midiAt(t), conf: 0.9 });
  return out;
}
const vibrato = (centre: number, cents: number, hz: number) => (t: number) =>
  centre + (cents / 100) * Math.sin(2 * Math.PI * hz * t);

describe("centre pitch (vibrato averaged out)", () => {
  it.each([4.5, 5.5, 7])(
    "removes a ±60 cent vibrato at %s Hz, centred and at the live head",
    (hz) => {
      const tr = frames(2, vibrato(60, 60, hz));
      const c = centrePitches(tr);
      for (let i = 0; i < c.length; i++) expect(Math.abs(c[i]! - 60) * 100).toBeLessThan(15);
      // Live: only the frames received so far.
      for (let n = 25; n <= tr.length; n += 7)
        expect(Math.abs(centreAtEnd(tr.slice(0, n)) - 60) * 100).toBeLessThan(15);
    },
  );

  it("follows a note change within about a window", () => {
    const tr = frames(2, (t) => (t < 1 ? 60 : 62));
    const c = centrePitches(tr);
    expect(c[Math.round(0.8 / HOP)]).toBeCloseTo(60, 6);
    expect(c[Math.round(1.2 / HOP)]).toBeCloseTo(62, 6);
  });

  it("does not average across unvoiced frames", () => {
    const tr = [
      ...frames(0.5, () => 60),
      { t: 0.5, midi: NaN, conf: 0 },
      ...frames(0.5, () => 67, 0.51),
    ];
    const c = centrePitches(tr);
    expect(c[49]).toBeCloseTo(60, 6);
    expect(Number.isNaN(c[50]!)).toBe(true);
    expect(c[51]).toBeCloseTo(67, 6);
  });
});
