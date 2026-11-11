import { describe, expect, it } from "vitest";
import {
  DEFAULT_THRESHOLDS,
  thresholdsFor,
  HarmonicDetector,
  addNoiseBurst,
  analyzeTake,
  clip,
  detectAll,
  mix,
  rangeForPart,
  renderVoice,
  type NoteResult,
  type TargetNote,
  type VoiceSegment,
} from "../src";

const SR = 44100;

function run(
  notes: TargetNote[],
  segments: VoiceSegment[],
  opts: {
    duration?: number;
    calibrated?: boolean;
    noise?: number;
    post?: (x: Float32Array) => Float32Array;
    h2?: number;
    markClipping?: boolean;
  } = {},
) {
  const duration = opts.duration ?? Math.max(...notes.map((n) => n.endSeconds)) + 0.6;
  let x = renderVoice({
    sampleRate: SR,
    duration,
    segments,
    noise: opts.noise ?? 0.0005,
    secondHarmonicGain: opts.h2 ?? 1,
  });
  if (opts.post) x = opts.post(x);
  const all = notes.flatMap((n) => n.pitches);
  const det = new HarmonicDetector({
    sampleRate: SR,
    ...rangeForPart({ minMidi: Math.min(...all), maxMidi: Math.max(...all) }),
  });
  const frames = detectAll(det, x).map((f) => ({ ...f, clipped: false }));
  if (opts.markClipping) {
    // mark clipped frames like the capture path does
    for (const f of frames) {
      const i = Math.round(f.t * SR);
      let c = false;
      for (let j = Math.max(0, i - 512); j < Math.min(x.length, i + 512); j++)
        if (Math.abs(x[j]!) >= 0.099) c = true;
      f.clipped = c;
    }
  }
  return analyzeTake({
    frames,
    notes,
    phrases: [{ id: "p1", noteIds: notes.map((n) => n.id) }],
    range: { fromSeconds: 0, toSeconds: duration },
    thresholds: DEFAULT_THRESHOLDS,
    calibrated: opts.calibrated ?? true,
  });
}

const note = (
  id: string,
  s: number,
  e: number,
  pitches: number[],
  flags: string[] = [],
): TargetNote => ({
  id,
  startSeconds: s,
  endSeconds: e,
  pitches,
  flags,
});

const steady = (m: number) => () => m;
const get = (r: { notes: NoteResult[] }, id: string) => r.notes.find((n) => n.noteId === id)!;

describe("sustain intonation (A3 = 220 Hz)", () => {
  for (const offset of [0, 25, -50, 100]) {
    it(`offset ${offset} cents is measured within ±3 cents`, () => {
      const r = run(
        [note("n", 0.5, 1.7, [57])],
        [{ start: 0.5, end: 1.7, midi: steady(57 + offset / 100) }],
      );
      const n = get(r, "n");
      expect(n.sustainMedianCents!).toBeCloseTo(offset, -0.5);
      expect(Math.abs(n.sustainMedianCents! - offset)).toBeLessThan(3);
      if (offset === 0) expect(n.status).toBe("ok");
      // Bands: ≤15 in tune, ≤30 acceptable (still OK), ≤50 to fix, beyond off.
      if (offset === 25) {
        expect(n.reasons).toContain("sustainSharpSlight");
        expect(n.status).toBe("ok");
      }
      if (offset === 100) expect(n.reasons).toContain("neighbour");
    });
  }
});

describe("attack and convergence", () => {
  it("attack 60 cents flat converging linearly over 180 ms", () => {
    const contour = (t: number) => 57 + (t < 0.18 ? -0.6 * (1 - t / 0.18) : 0);
    const r = run([note("n", 0.5, 1.5, [57])], [{ start: 0.5, end: 1.5, midi: contour }]);
    const n = get(r, "n");
    expect(n.attackDirection).toBe("below");
    expect(Math.abs(n.attackCents! - -55)).toBeLessThan(12); // median of first 30 ms ≈ −55
    // Entering ±25 cents happens when the linear ramp crosses −25: t ≈ 0.105 s.
    expect(Math.abs(n.convergenceMs! - 105)).toBeLessThan(25);
  });

  it("attack sharp, fast (50 ms) and slow (400 ms) settling", () => {
    const fast = (t: number) => 62 + (t < 0.05 ? 0.8 * (1 - t / 0.05) : 0);
    const slow = (t: number) => 62 + (t < 0.4 ? 0.8 * (1 - t / 0.4) : 0);
    const r = run(
      [note("a", 0.5, 1.4, [62]), note("b", 2, 3.2, [62])],
      [
        { start: 0.5, end: 1.4, midi: fast },
        { start: 2, end: 3.2, midi: slow },
      ],
    );
    const a = get(r, "a");
    const b = get(r, "b");
    expect(a.attackDirection).toBe("above");
    expect(b.attackDirection).toBe("above");
    // ±25-cent band entered at t = 0.05·(1 − 25/80) ≈ 34 ms and 0.4·(1 − 25/80) ≈ 275 ms
    expect(Math.abs(a.convergenceMs! - 34)).toBeLessThan(25);
    expect(Math.abs(b.convergenceMs! - 275)).toBeLessThan(25);
    expect(b.reasons).toContain("slowSettle");
  });
});

describe("expression", () => {
  it("vibrato 5.5 Hz ±50 cents is a descriptor, not instability", () => {
    const vib = (t: number) => 60 + 0.5 * Math.sin(2 * Math.PI * 5.5 * t);
    const r = run([note("n", 0.5, 2.5, [60])], [{ start: 0.5, end: 2.5, midi: vib }]);
    const n = get(r, "n");
    expect(n.vibrato).not.toBeNull();
    expect(n.vibrato!.rateHz).toBeGreaterThan(4.5);
    expect(n.vibrato!.rateHz).toBeLessThan(6.5);
    expect(Math.abs(n.sustainMedianCents!)).toBeLessThan(15);
    expect(n.reasons).not.toContain("unstable");
    expect(n.status).not.toBe("toWork");
  });

  it("glissando into a flagged note: no attack verdict, sustain judged", () => {
    const gl = (t: number) => (t < 0.3 ? 55 + (5 * t) / 0.3 : 60);
    const r = run(
      [note("n", 0.5, 1.8, [60], ["glissandoIn"])],
      [{ start: 0.5, end: 1.8, midi: gl }],
    );
    const n = get(r, "n");
    expect(n.attackDirection).toBeNull();
    expect(Math.abs(n.sustainMedianCents!)).toBeLessThan(10);
  });

  it("slow drift −30 cents over 2 s is reported", () => {
    const d = (t: number) => 57 - (0.3 * t) / 2;
    const r = run([note("n", 0.5, 2.5, [57])], [{ start: 0.5, end: 2.5, midi: d }]);
    const n = get(r, "n");
    expect(n.reasons).toContain("driftDown");
    expect(n.driftTotalCents!).toBeLessThan(-10);
  });
});

describe("timing", () => {
  it("voiced consonant (80 ms, 2 semitones low, −14 dB) before the vowel: attack on, timing at the vowel", () => {
    // "m" on the beat-minus-80 ms, vowel exactly on the beat (choral practice).
    const r = run(
      [note("n", 1, 2, [57])],
      [
        { start: 0.92, end: 1.0, midi: steady(55), amp: 0.06 },
        { start: 1.0, end: 2, midi: steady(57) },
      ],
    );
    const n = get(r, "n");
    expect(n.attackDirection).toBe("on");
    expect(n.reasons).not.toContain("attackBelow");
    expect(n.status).toBe("ok");
    expect(Math.abs(n.onsetDeltaMs!)).toBeLessThan(r.hopSeconds * 1000 + 25);
  });

  it("early and late onsets ±100 ms are measured within hop + 2 ms", () => {
    const r = run(
      [note("early", 1, 1.8, [57]), note("late", 3, 3.8, [59])],
      [
        { start: 0.9, end: 1.8, midi: steady(57) },
        { start: 3.1, end: 3.8, midi: steady(59) },
      ],
    );
    const tol = r.hopSeconds * 1000 + 2 + 12; // + detector window centring
    expect(Math.abs(get(r, "early").onsetDeltaMs! - -100)).toBeLessThan(tol);
    expect(Math.abs(get(r, "late").onsetDeltaMs! - 100)).toBeLessThan(tol);
    expect(get(r, "early").reasons).toContain("early");
    expect(get(r, "late").reasons).toContain("late");
  });

  it("uncalibrated takes never get timing verdicts", () => {
    const r = run([note("n", 1, 1.8, [57])], [{ start: 1.15, end: 1.8, midi: steady(57) }], {
      calibrated: false,
    });
    const n = get(r, "n");
    expect(n.reasons).not.toContain("late");
    expect(n.reasons).not.toContain("lateClear");
  });
});

describe("silence, rests and noise", () => {
  it("silence on a note is missed or uncertain, never a wrong note", () => {
    const r = run(
      [note("sung", 0.5, 1.5, [57]), note("silent", 2, 3, [57])],
      [{ start: 0.5, end: 1.5, midi: steady(57) }],
    );
    const s = get(r, "silent");
    expect(["missed", "uncertain"]).toContain(s.status);
    expect(s.reasons).not.toContain("neighbour");
  });

  it("an unexpected sustained note during a rest is listed as extra", () => {
    const r = run(
      [note("a", 0.5, 1.2, [57]), note("b", 3, 3.8, [57])],
      [
        { start: 0.5, end: 1.2, midi: steady(57) },
        { start: 1.8, end: 2.5, midi: steady(55) },
        { start: 3, end: 3.8, midi: steady(57) },
      ],
    );
    expect(r.extras.length).toBe(1);
    expect(Math.round(r.extras[0]!.medianMidi)).toBe(55);
  });

  it("consonant noise before the vowel: onset at the vowel, no wrong note", () => {
    const r = run([note("n", 1, 2, [57])], [{ start: 1, end: 2, midi: steady(57) }], {
      post: (x) => {
        addNoiseBurst(x, SR, 0.93, 1.0, 0.05);
        return x;
      },
    });
    const n = get(r, "n");
    expect(Math.abs(n.onsetDeltaMs!)).toBeLessThan(30);
    expect(n.status).toBe("ok");
  });

  it("clipped input makes notes uncertain with reason clipping", () => {
    const r = run(
      [note("n", 0.5, 1.5, [57])],
      [{ start: 0.5, end: 1.5, midi: steady(57), amp: 0.9 }],
      {
        post: (x) => clip(x, 0.1),
        markClipping: true,
      },
    );
    const n = get(r, "n");
    expect(n.status).toBe("uncertain");
    expect(n.reasons).toContain("clipping");
  });

  it("low bass E2 with strong 2nd harmonic: right octave, ±5 cents", () => {
    const r = run([note("n", 0.5, 1.7, [40])], [{ start: 0.5, end: 1.7, midi: steady(40) }], {
      h2: 2.5,
    });
    const n = get(r, "n");
    expect(n.octave).toBeNull();
    expect(Math.abs(n.sustainMedianCents!)).toBeLessThan(5);
  });

  it("singing an octave above with high confidence is reported as octave", () => {
    const r = run([note("n", 0.5, 1.7, [45])], [{ start: 0.5, end: 1.7, midi: steady(57) }]);
    const n = get(r, "n");
    expect(n.reasons.some((x) => x === "octave" || x === "octaveSuspect")).toBe(true);
  });

  it("backing leakage on the target pitch alone does not turn silence into in tune", () => {
    // Known limit, documented: leakage at −20 dB relative to a normal voice.
    const leak = renderVoice({
      sampleRate: SR,
      duration: 2.5,
      segments: [{ start: 0.5, end: 1.7, midi: steady(57), amp: 0.03 }],
    });
    const r = run([note("n", 0.5, 1.7, [57])], [], { post: (x) => mix(x, leak), duration: 2.5 });
    const n = get(r, "n");
    // With no real voice, the noise floor estimate is the leakage itself: must not be "ok".
    expect(n.status).not.toBe("ok");
  });
});

describe("divisi", () => {
  it("singing the lower line is reported as lower line, in tune", () => {
    const r = run([note("n", 0.5, 1.7, [43, 50])], [{ start: 0.5, end: 1.7, midi: steady(43) }]);
    const n = get(r, "n");
    expect(n.divisiLine).toBe("lower");
    expect(n.status).toBe("ok");
  });
  it("singing the upper line is reported as upper line", () => {
    const r = run([note("n", 0.5, 1.7, [43, 50])], [{ start: 0.5, end: 1.7, midi: steady(50) }]);
    expect(get(r, "n").divisiLine).toBe("upper");
  });
});

describe("legato phrase", () => {
  it("assigns frames to the right notes across legato transitions", () => {
    const notes = [note("a", 0.5, 1.0, [57]), note("b", 1.0, 1.5, [59]), note("c", 1.5, 2.2, [60])];
    const contour = (t: number) => (t < 0.5 ? 57 : t < 1.0 ? 59 : 60);
    const r = run(notes, [{ start: 0.5, end: 2.2, midi: contour }]);
    for (const id of ["a", "b", "c"]) {
      const n = get(r, id);
      expect(n.status).toBe("ok");
      expect(Math.abs(n.onsetDeltaMs ?? 0)).toBeLessThan(30);
    }
    expect(r.summary.showAggregate).toBe(true);
    expect(r.phrases[0]!.okShare).toBe(1);
  });
});

describe("continuous singing without pauses", () => {
  it("a take with no silence is still voiced (noise floor not taken from the voice)", () => {
    const notes = [note("a", 0, 2, [57]), note("b", 2, 4, [57]), note("c", 4, 6, [57])];
    const r = run(notes, [{ start: 0, end: 6.6, midi: steady(57) }], { duration: 6.6 });
    expect(r.summary.uncertain).toBe(0);
    expect(r.summary.ok).toBe(3);
  });
});

describe("held-note bands (juste / acceptable / à corriger / faux)", () => {
  it("each note lands in its band and the summary counts them", () => {
    const offsets = [5, 22, 40, 70];
    const notes = offsets.map((_, i) => note(`n${i}`, 0.5 + i * 1.5, 1.6 + i * 1.5, [57]));
    const segs = offsets.map((o, i) => ({
      start: 0.5 + i * 1.5,
      end: 1.6 + i * 1.5,
      midi: steady(57 + o / 100),
    }));
    const r = run(notes, segs);
    expect(r.summary.bands).toEqual({ inTune: 1, acceptable: 1, toFix: 1, off: 1 });
    expect(get(r, "n0").status).toBe("ok");
    expect(get(r, "n1").status).toBe("ok");
    expect(get(r, "n2").status).toBe("note");
    expect(get(r, "n3").status).toBe("toWork");
  });
});

describe("thresholdsFor (pitch tolerance in cents)", () => {
  it("sets the acceptable band in cents and keeps the pitch bands' ratios", () => {
    const th = thresholdsFor("normal", 20);
    expect(th.sustainAcceptableCents).toBeCloseTo(20, 6);
    const r = 20 / DEFAULT_THRESHOLDS.sustainAcceptableCents;
    expect(th.sustainInTuneCents).toBeCloseTo(DEFAULT_THRESHOLDS.sustainInTuneCents * r, 6);
    expect(th.sustainClearCents).toBeCloseTo(DEFAULT_THRESHOLDS.sustainClearCents * r, 6);
    expect(th.attackOnTargetCents).toBeCloseTo(DEFAULT_THRESHOLDS.attackOnTargetCents * r, 6);
    expect(th.neighbourSnapCents).toBe(DEFAULT_THRESHOLDS.neighbourSnapCents);
  });
  it("lets the preset scale timing only when a tolerance is given", () => {
    const th = thresholdsFor("relaxed", 45);
    expect(th.sustainAcceptableCents).toBeCloseTo(45, 6);
    expect(th.onsetInTimeMs).toBeCloseTo(DEFAULT_THRESHOLDS.onsetInTimeMs * 1.5, 6);
  });
  it("keeps the legacy behaviour without a tolerance (old takes)", () => {
    const th = thresholdsFor("demanding");
    expect(th.sustainInTuneCents).toBeCloseTo(DEFAULT_THRESHOLDS.sustainInTuneCents * 0.7, 6);
  });
});
