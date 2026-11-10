import { describe, expect, it } from "vitest";
import { analyzeClickSync, makeChirp, measureRoundTrip, prng, renderVoice } from "../src";

const SR = 48000;

function loopback(
  delay: number,
  noiseDb: number,
  reverb = false,
  gain = 0.2,
): { rec: Float32Array; emitted: number[] } {
  const chirp = makeChirp(SR);
  const rec = new Float32Array(SR * 6);
  const emitted: number[] = [];
  const rand = prng(11);
  const noise = Math.pow(10, noiseDb / 20);
  for (let k = 0; k < 8; k++) {
    const at = Math.round((0.3 + k * 0.6) * SR);
    emitted.push(at);
    const d = at + delay * SR;
    for (let i = 0; i < chirp.length; i++) {
      const pos = d + i;
      const i0 = Math.floor(pos);
      const frac = pos - i0;
      rec[i0] = rec[i0]! + gain * chirp[i]! * (1 - frac);
      rec[i0 + 1] = rec[i0 + 1]! + gain * chirp[i]! * frac;
      if (reverb) {
        const r = Math.round(pos + 0.013 * SR);
        rec[r] = rec[r]! + 0.4 * gain * chirp[i]!;
      }
    }
  }
  for (let i = 0; i < rec.length; i++) rec[i] = rec[i]! + noise * (rand() * 2 - 1);
  return { rec, emitted };
}

describe("round trip (I07-A1)", () => {
  for (const delay of [0.02, 0.08, 0.25]) {
    it(`recovers ${delay * 1000} ms within ±1 ms with −30 dB noise and reverb`, () => {
      const { rec, emitted } = loopback(delay + 0.000123, -30, true);
      const r = measureRoundTrip(rec, SR, makeChirp(SR), emitted);
      expect(r.medianMs).not.toBeNull();
      expect(Math.abs(r.medianMs! - (delay + 0.000123) * 1000)).toBeLessThan(1);
      expect(r.accepted).toBeGreaterThanOrEqual(6);
    });
  }
  it("rejects a recording without the signal", () => {
    const { rec, emitted } = loopback(0.05, -30, false, 0);
    const r = measureRoundTrip(rec, SR, makeChirp(SR), emitted);
    expect(r.medianMs).toBeNull();
  });
});

describe("click sync", () => {
  it("measures a singer anticipating clicks by 30 ms", () => {
    const clicks = Array.from({ length: 8 }, (_, k) => 0.5 + k * (60 / 90));
    const x = renderVoice({
      sampleRate: SR,
      duration: 6.5,
      segments: clicks.map((c) => ({ start: c - 0.03, end: c + 0.2, midi: () => 55, amp: 0.3 })),
      noise: 0.0005,
      ramp: 0.004,
    });
    const r = analyzeClickSync(x, SR, clicks, -60);
    expect(r.medianMs).not.toBeNull();
    expect(Math.abs(r.medianMs! - -30)).toBeLessThan(5);
  });
});
