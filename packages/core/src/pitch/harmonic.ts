/*
 * Harmonic-grouping pitch analyzer.
 *
 * TypeScript port of the Performous analyzer (game/analyzer.cc, game/tone.cc),
 * Copyright (C) 2006-2022 The Performous Team, GPL-2.0-or-later.
 * https://github.com/performous/performous
 *
 * Changes from the original:
 * - streaming API producing PitchFrame objects with a confidence value;
 * - configurable FFT size, hop, frequency range (part range, I05-R1) and a
 *   level offset to cope with quiet headset microphones;
 * - no mic pass-through, no resampling.
 */
import { fftInPlace } from "../fft";
import type { DetectorOptions, PitchDetector, PitchFrame } from "./types";

const MAXHARM = 48;
const MINAGE = 2;
const FFT_MAXFREQ = 5000;

interface Peak {
  freq: number;
  db: number;
}

interface Tone {
  freq: number;
  db: number;
  stabledb: number;
  age: number;
  harmonicCount: number;
}

function toneEq(a: number, b: number): boolean {
  return Math.abs(a / b - 1) < 0.05;
}
function toneLess(a: number, b: number): boolean {
  return a < b && !toneEq(a, b);
}

export interface HarmonicOptions extends DetectorOptions {
  fftSize?: number;
  step?: number;
  /** Positive values make the analyzer more sensitive (thresholds lowered by this many dB). */
  levelOffsetDb?: number;
}

export class HarmonicDetector implements PitchDetector {
  readonly name = "harmonic";
  readonly hopSeconds: number;
  readonly windowSeconds: number;
  private readonly n: number;
  private readonly step: number;
  private readonly rate: number;
  private readonly minHz: number;
  private readonly maxHz: number;
  private readonly off: number;
  private readonly window: Float64Array;
  private readonly lastPhase: Float64Array;
  private readonly re: Float64Array;
  private readonly im: Float64Array;
  private buf: Float32Array;
  private bufLen = 0;
  private consumed = 0;
  private tones: Tone[] = [];
  private oldFreq = 0;

  constructor(opts: HarmonicOptions) {
    this.rate = opts.sampleRate;
    this.n = opts.fftSize ?? (opts.minHz < 70 ? 2048 : 1024);
    this.step = opts.step ?? Math.round(opts.sampleRate / 240);
    this.minHz = opts.minHz;
    this.maxHz = opts.maxHz;
    this.off = opts.levelOffsetDb ?? 15;
    this.hopSeconds = this.step / this.rate;
    this.windowSeconds = this.n / this.rate;
    this.window = new Float64Array(this.n);
    for (let i = 0; i < this.n; i++) {
      // Hamming window
      this.window[i] = 0.53836 - 0.46164 * Math.cos((2 * Math.PI * i) / (this.n - 1));
    }
    this.lastPhase = new Float64Array(this.n / 2 + 1);
    this.re = new Float64Array(this.n);
    this.im = new Float64Array(this.n);
    this.buf = new Float32Array(this.n * 4);
  }

  reset(): void {
    this.bufLen = 0;
    this.consumed = 0;
    this.tones = [];
    this.oldFreq = 0;
    this.lastPhase.fill(0);
  }

  process(samples: Float32Array): PitchFrame[] {
    if (this.bufLen + samples.length > this.buf.length) {
      const nb = new Float32Array(Math.max(this.buf.length * 2, this.bufLen + samples.length));
      nb.set(this.buf.subarray(0, this.bufLen));
      this.buf = nb;
    }
    this.buf.set(samples, this.bufLen);
    this.bufLen += samples.length;
    const out: PitchFrame[] = [];
    let pos = 0;
    while (this.bufLen - pos >= this.n) {
      out.push(this.analyzeAt(pos));
      pos += this.step;
    }
    if (pos > 0) {
      this.buf.copyWithin(0, pos, this.bufLen);
      this.bufLen -= pos;
      this.consumed += pos;
    }
    return out;
  }

  private analyzeAt(pos: number): PitchFrame {
    const n = this.n;
    const re = this.re;
    const im = this.im;
    // Level of the most recent hop (the rest of the window is overlap).
    let s2 = 0;
    for (let i = pos + n - this.step; i < pos + n; i++) {
      const v = this.buf[i]!;
      s2 += v * v;
    }
    const rmsDb = s2 > 0 ? 10 * Math.log10(s2 / this.step) : -Infinity;
    for (let i = 0; i < n; i++) {
      re[i] = this.buf[pos + i]! * this.window[i]!;
      im[i] = 0;
    }
    fftInPlace(re, im);
    this.calcTones();
    const tone = this.findTone();
    const t = (this.consumed + pos + n / 2) / this.rate;
    if (!tone) return { t, f0Hz: null, confidence: 0, rmsDb };
    // Confidence: level above the detection floor, harmonic support and stability (age).
    const levelScore = clamp01((tone.db + 50 + this.off) / 25);
    const ageScore = clamp01(tone.age / 4);
    const harmScore = clamp01(tone.harmonicCount / 3);
    const confidence = clamp01(levelScore * (0.5 + 0.5 * ageScore) * (0.6 + 0.4 * harmScore));
    return { t, f0Hz: tone.freq, confidence, rmsDb };
  }

  private calcTones(): void {
    const n = this.n;
    const freqPerBin = this.rate / n;
    const stepRate = this.rate / this.step;
    const phaseStep = this.step / n;
    const normCoeff = 1 / n;
    const off = this.off;
    const minMagnitude = Math.pow(10, (-80 - off) / 20) / normCoeff;
    const kMin = Math.max(1, Math.floor(45 / freqPerBin));
    const kMax = Math.min(n / 2, Math.floor(FFT_MAXFREQ / freqPerBin));
    const peaks: Peak[] = new Array(kMax + 1);
    for (let k = 0; k <= kMax; k++) peaks[k] = { freq: 0, db: -Infinity };
    for (let k = 1; k <= kMax; k++) {
      const r = this.re[k]!;
      const i = this.im[k]!;
      const magnitude = Math.hypot(r, i);
      const phase = Math.atan2(i, r) / (2 * Math.PI);
      const delta = phase - this.lastPhase[k]!;
      this.lastPhase[k] = phase;
      // Use phase difference over a step to calculate what the frequency must be.
      const freq = stepRate * (Math.round(k * phaseStep - delta) + delta);
      if (freq > 1 && magnitude > minMagnitude) {
        peaks[k] = { freq, db: 20 * Math.log10(normCoeff * magnitude) };
      }
    }
    // Prefilter: keep local maxima only.
    let prevdb = peaks[0]!.db;
    for (let k = 1; k < kMax; k++) {
      const db = peaks[k]!.db;
      if (db > prevdb) clearPeak(peaks[k - 1]!);
      if (db < prevdb) clearPeak(peaks[k]!);
      prevdb = db;
    }
    const match = (p: number): Peak => {
      let best = p;
      if (peaks[p - 1] && peaks[p - 1]!.db > peaks[best]!.db) best = p - 1;
      if (peaks[p + 1] && peaks[p + 1]!.db > peaks[best]!.db) best = p + 1;
      return peaks[best]!;
    };
    const tones: Tone[] = [];
    for (let k = kMax - 1; k >= kMin; k--) {
      if (peaks[k]!.db < -60 - off) continue;
      // Find the best divider for getting the fundamental from peaks[k].
      let bestDiv = 1;
      let bestScore = 0;
      for (let div = 2; div <= MAXHARM && Math.floor(k / div) > 1; div++) {
        const freq = peaks[k]!.freq / div;
        // The fundamental itself must be present (not necessarily strong): otherwise a ghost
        // at a submultiple steals the real note's harmonics (high voices, I05 2026-11-11).
        // Compared with the strongest matching harmonic, so background noise does not count.
        const f1 = match(Math.floor(k / div));
        if (Math.abs(f1.freq / freq - 1) > 0.03) continue;
        let score = 0;
        let strongest = peaks[k]!.db;
        for (let h = 1; h < div && h < 8; h++) {
          const p = match(Math.floor((k * h) / div));
          score--;
          if (p.db < -80 - off || Math.abs(p.freq / h / freq - 1) > 0.03) continue;
          if (h === 1) score += 4; // extra for the fundamental
          score += 2;
          strongest = Math.max(strongest, p.db);
        }
        if (f1.db < strongest - 30) continue;
        if (score > bestScore) {
          bestScore = score;
          bestDiv = div;
        }
      }
      // Build a tone from the fundamental and all its harmonics.
      let count = 0;
      const freq = peaks[k]!.freq / bestDiv;
      let tdb = peaks[k]!.db;
      let tfreq = 0;
      for (let h = 1; h <= bestDiv; h++) {
        const p = match(Math.floor((k * h) / bestDiv));
        if (Math.abs(p.freq / h / freq - 1) > 0.03) continue;
        if (p.db > tdb - 10) {
          tdb = Math.max(tdb, p.db);
          count++;
          tfreq += p.freq / h;
        }
        clearPeak(p);
      }
      if (count === 0) continue;
      tfreq /= count;
      // If the tone seems strong enough, add it (-3 dB compensation per harmonic).
      if (tdb > -40 - off - 3 * count) {
        tones.push({ freq: tfreq, db: tdb, stabledb: tdb, age: 0, harmonicCount: count });
      }
    }
    this.tones = this.mergeWithOld(tones);
  }

  private mergeWithOld(tones: Tone[]): Tone[] {
    tones.sort((a, b) => a.freq - b.freq);
    const result = tones;
    let it = 0;
    for (const old of this.tones) {
      while (it < result.length && toneLess(result[it]!.freq, old.freq)) it++;
      if (it < result.length && toneEq(result[it]!.freq, old.freq)) {
        const t = result[it]!;
        t.age = old.age + 1;
        t.stabledb = 0.8 * old.stabledb + 0.2 * t.db;
        t.freq = 0.5 * old.freq + 0.5 * t.freq;
      } else if (old.db > -70 - this.off) {
        // Insert a decayed version of the old tone.
        result.splice(it, 0, { ...old, db: old.db - 5, stabledb: old.stabledb - 0.1 });
      }
    }
    return result;
  }

  /**
   * Finds a tone within the search range. Performous prefers tones near 300 Hz (karaoke voices);
   * here the preference is centred on the searched range (the part's tessitura), flat over most of
   * it, so high soprano notes are not beaten by weaker low tones. Ghost tones at a submultiple
   * (1/2–1/4) of a stronger tone are ignored: they come from grouping that tone's harmonics.
   */
  private findTone(): Tone | null {
    if (this.tones.length === 0) {
      this.oldFreq = 0;
      return null;
    }
    let maxDb = -Infinity;
    for (const t of this.tones) maxDb = Math.max(maxDb, t.db);
    const centre = Math.log2(Math.sqrt(this.minHz * this.maxHz));
    const flat = Math.max(4, (12 * Math.log2(this.maxHz / this.minHz)) / 2 - 12);
    let best: Tone | null = null;
    let bestScore = -Infinity;
    for (const t of this.tones) {
      if (t.db < maxDb - 20 || t.freq < this.minHz || t.age < MINAGE) continue;
      if (t.freq > this.maxHz) break;
      if (this.isGhost(t)) continue;
      const dist = Math.abs(12 * (Math.log2(t.freq) - centre));
      let score = t.db - 1.5 * Math.max(0, dist - flat);
      if (this.oldFreq !== 0 && Math.abs(t.freq / this.oldFreq - 1) < 0.05) score += 10;
      if (score > bestScore) {
        best = t;
        bestScore = score;
      }
    }
    this.oldFreq = best ? best.freq : 0;
    return best;
  }

  private isGhost(t: Tone): boolean {
    for (const o of this.tones) {
      if (o === t || o.db < t.db) continue;
      const m = o.freq / t.freq;
      const r = Math.round(m);
      if (r >= 2 && r <= 4 && Math.abs(m / r - 1) < 0.03) return true;
    }
    return false;
  }
}

function clearPeak(p: Peak): void {
  p.freq = 0;
  p.db = -Infinity;
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}
