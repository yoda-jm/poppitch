/** YIN pitch detector (de Cheveigné & Kawahara, 2002), streaming. */
import type { DetectorOptions, PitchDetector, PitchFrame } from "./types";

export interface YinOptions extends DetectorOptions {
  threshold?: number;
  hopSeconds?: number;
}

export class YinDetector implements PitchDetector {
  readonly name = "yin";
  readonly hopSeconds: number;
  readonly windowSeconds: number;
  private readonly rate: number;
  private readonly w: number;
  private readonly tauMin: number;
  private readonly tauMax: number;
  private readonly hop: number;
  private readonly threshold: number;
  private readonly d: Float64Array;
  private buf: Float32Array;
  private bufLen = 0;
  private consumed = 0;

  constructor(opts: YinOptions) {
    this.rate = opts.sampleRate;
    this.tauMin = Math.max(2, Math.floor(opts.sampleRate / opts.maxHz));
    this.tauMax = Math.ceil(opts.sampleRate / opts.minHz);
    // Integration window: at least 2 periods of the lowest frequency.
    this.w = Math.max(this.tauMax * 2, 512);
    this.hop = Math.round(opts.sampleRate * (opts.hopSeconds ?? 0.005));
    this.threshold = opts.threshold ?? 0.15;
    this.hopSeconds = this.hop / this.rate;
    this.windowSeconds = (this.w + this.tauMax) / this.rate;
    this.d = new Float64Array(this.tauMax + 2);
    this.buf = new Float32Array((this.w + this.tauMax) * 4);
  }

  reset(): void {
    this.bufLen = 0;
    this.consumed = 0;
  }

  process(samples: Float32Array): PitchFrame[] {
    if (this.bufLen + samples.length > this.buf.length) {
      const nb = new Float32Array(Math.max(this.buf.length * 2, this.bufLen + samples.length));
      nb.set(this.buf.subarray(0, this.bufLen));
      this.buf = nb;
    }
    this.buf.set(samples, this.bufLen);
    this.bufLen += samples.length;
    const need = this.w + this.tauMax + 1;
    const out: PitchFrame[] = [];
    let pos = 0;
    while (this.bufLen - pos >= need) {
      out.push(this.analyzeAt(pos));
      pos += this.hop;
    }
    if (pos > 0) {
      this.buf.copyWithin(0, pos, this.bufLen);
      this.bufLen -= pos;
      this.consumed += pos;
    }
    return out;
  }

  private analyzeAt(pos: number): PitchFrame {
    const x = this.buf;
    const w = this.w;
    let e = 0;
    for (let i = pos; i < pos + w; i++) e += x[i]! * x[i]!;
    const rmsDb = e > 0 ? 10 * Math.log10(e / w) : -Infinity;
    const t = (this.consumed + pos + (w + this.tauMax) / 2) / this.rate;
    const d = this.d;
    d[0] = 1;
    let running = 0;
    for (let tau = 1; tau <= this.tauMax; tau++) {
      let s = 0;
      for (let i = pos; i < pos + w; i++) {
        const diff = x[i]! - x[i + tau]!;
        s += diff * diff;
      }
      running += s;
      d[tau] = running > 0 ? (s * tau) / running : 1;
    }
    let tauEst = -1;
    for (let tau = this.tauMin; tau <= this.tauMax; tau++) {
      if (d[tau]! < this.threshold) {
        while (tau + 1 <= this.tauMax && d[tau + 1]! < d[tau]!) tau++;
        tauEst = tau;
        break;
      }
    }
    if (tauEst < 0) {
      // No dip below threshold: take the global minimum but report low confidence.
      let best = this.tauMin;
      for (let tau = this.tauMin; tau <= this.tauMax; tau++) if (d[tau]! < d[best]!) best = tau;
      const conf = Math.max(0, 1 - d[best]!) * 0.5;
      if (conf < 0.2) return { t, f0Hz: null, confidence: conf, rmsDb };
      tauEst = best;
    }
    // Parabolic interpolation.
    let better = tauEst;
    if (tauEst > 1 && tauEst < this.tauMax) {
      const s0 = d[tauEst - 1]!;
      const s1 = d[tauEst]!;
      const s2 = d[tauEst + 1]!;
      const den = 2 * (2 * s1 - s2 - s0);
      if (den !== 0) better = tauEst + (s2 - s0) / den;
    }
    const confidence = Math.max(0, Math.min(1, 1 - d[tauEst]!));
    return { t, f0Hz: this.rate / better, confidence, rmsDb };
  }
}
