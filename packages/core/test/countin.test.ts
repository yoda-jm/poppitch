import { describe, expect, it } from "vitest";
import { countInTimes } from "../src/timing";

// 4/4 at 0.5 s a beat, downbeats at 0, 2, 4 …
const grid = (pickup = 0) =>
  Array.from({ length: 24 }, (_, k) => ({
    seconds: k * 0.5,
    downbeat: (k - pickup) % 4 === 0 && k >= pickup,
  }));

describe("count-in on the beat grid (I04-R4)", () => {
  it("from a downbeat: one bar of clicks, accent on the first", () => {
    const c = countInTimes(grid(), 4, 1, 4);
    expect(c.map((x) => x.p)).toEqual([2, 2.5, 3, 3.5]);
    expect(c.map((x) => x.accent)).toEqual([true, false, false, false]);
  });

  it("from the middle of a beat: clicks on the grid, accents on the bar's downbeat", () => {
    // 5.3 s is in beat 3 of the bar starting at 4 s; the next beat is 5.5 s (beat 4).
    const c = countInTimes(grid(), 5.3, 1, 4);
    expect(c.map((x) => x.p)).toEqual([3.5, 4, 4.5, 5]);
    expect(c.map((x) => x.accent)).toEqual([false, true, false, false]);
    for (const x of c) expect(x.p).toBeLessThan(5.3);
  });

  it("a pickup of one beat is counted from the right beat", () => {
    // Beat 0 is a pickup (beat 4); the first downbeat is at 0.5 s.
    const c = countInTimes(grid(1), 0, 1, 4);
    expect(c.map((x) => x.p)).toEqual([-2, -1.5, -1, -0.5]);
    expect(c.map((x) => x.accent)).toEqual([false, true, false, false]);
  });

  it("no count-in", () => {
    expect(countInTimes(grid(), 3, 0, 4)).toEqual([]);
  });
});
