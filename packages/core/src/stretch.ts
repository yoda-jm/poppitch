/**
 * Time stretching without pitch change (WSOLA, Verhelst & Roelands 1993): the output is built
 * from overlapping windowed frames of the input, each taken within a small tolerance of its
 * nominal position where it best continues the previous frame. Speech and singing come out
 * without the "phasiness" of a phase vocoder; timing drifts by at most the tolerance.
 *
 * Output sample m corresponds to input sample m / factor (± toleranceS).
 */

export interface StretchOptions {
  /** Frame length (s). */
  frameS?: number;
  /** Search range around the nominal position (s); also the worst timing error. */
  toleranceS?: number;
}

const DECIM = 8;

/** Box-filtered, decimated copy used for the coarse similarity search. */
function decimate(x: Float32Array): Float32Array {
  const out = new Float32Array(Math.ceil(x.length / DECIM));
  for (let i = 0, j = 0; i < x.length; i += DECIM, j++) {
    let s = 0;
    for (let k = 0; k < DECIM && i + k < x.length; k++) s += x[i + k]!;
    out[j] = s / DECIM;
  }
  return out;
}

interface Geometry {
  n: number;
  hs: number;
  ha: number;
  tol: number;
  pad: number;
  outLen: number;
}

function geometry(len: number, sampleRate: number, factor: number, opts: StretchOptions): Geometry {
  if (!(factor > 0)) throw new Error(`invalid stretch factor ${factor}`);
  const n = 2 * Math.round(((opts.frameS ?? 0.03) * sampleRate) / 2);
  const hs = n / 2; // output hop: 50 % overlap of periodic Hann windows sums to 1
  const tol = Math.max(DECIM, Math.round((opts.toleranceS ?? 0.008) * sampleRate));
  return { n, hs, ha: hs / factor, tol, pad: tol + n, outLen: Math.round(len * factor) };
}

/** Input with zero padding so every candidate frame is in bounds. */
function padded(input: Float32Array, g: Geometry, len = input.length): Float32Array {
  const x = new Float32Array(Math.max(len, input.length) + 2 * g.pad + g.n);
  x.set(input, g.pad);
  return x;
}

/** Where each output frame is read from (an alignment computed once, applicable to several tracks). */
export interface StretchPlan {
  sampleRate: number;
  factor: number;
  inputLength: number;
  /** Start of frame k in the input (may be negative near the start). */
  positions: Int32Array;
}

/**
 * Chooses the input position of every output frame for stretching `input` so it lasts `factor`
 * times as long (factor > 1 = slower). Compute it on the mix and apply it to each of its
 * tracks with `applyStretch`, so the tracks stay in step with each other.
 */
export function stretchPlan(
  input: Float32Array,
  sampleRate: number,
  factor: number,
  opts: StretchOptions = {},
): StretchPlan {
  const g = geometry(input.length, sampleRate, factor, opts);
  const { n, hs, ha, tol, pad } = g;
  const x = padded(input, g);
  const xd = decimate(x);
  // Prefix sums of squares of the decimated signal, for normalised correlation.
  const e2 = new Float64Array(xd.length + 1);
  for (let i = 0; i < xd.length; i++) e2[i + 1] = e2[i]! + xd[i]! * xd[i]!;
  const ovl = hs; // compared length: the overlap with the previous frame
  const ovlD = Math.floor(ovl / DECIM);
  const tolD = Math.floor(tol / DECIM);

  const frames = Math.ceil(g.outLen / hs) + 1;
  const positions = new Int32Array(frames);
  let prev = pad; // input position (in x) of the previous frame
  for (let k = 0; k < frames; k++) {
    // Frame centres line up: output centre k·hs + n/2 takes the input around (k·hs + n/2) / factor.
    const nominal = pad + Math.round(k * ha + (n / 2) * (1 / factor - 1));
    let pos = nominal;
    if (k > 0) {
      // The frame should start where the previous one would naturally have continued.
      const nat = prev + hs;
      const natD = Math.floor(nat / DECIM);
      const natE = e2[natD + ovlD]! - e2[natD]!;
      if (natE > 1e-9 * ovlD) {
        const c0 = Math.floor(nominal / DECIM);
        let best = -Infinity;
        let bestD = c0;
        for (let c = Math.max(0, c0 - tolD); c <= c0 + tolD && c + ovlD < xd.length; c++) {
          let s = 0;
          for (let i = 0; i < ovlD; i++) s += xd[c + i]! * xd[natD + i]!;
          const score = s / Math.sqrt(e2[c + ovlD]! - e2[c]! + 1e-12);
          if (score > best) {
            best = score;
            bestD = c;
          }
        }
        // Refine at full rate around the coarse winner, within the tolerance.
        let bestFull = bestD * DECIM;
        let bestS = -Infinity;
        const lo = Math.max(0, nominal - tol, bestD * DECIM - DECIM);
        const hi = Math.min(nominal + tol, bestD * DECIM + DECIM, x.length - ovl - 1);
        for (let c = lo; c <= hi; c++) {
          let s = 0;
          let e = 0;
          for (let i = 0; i < ovl; i += 4) {
            s += x[c + i]! * x[nat + i]!;
            e += x[c + i]! * x[c + i]!;
          }
          const score = s / Math.sqrt(e + 1e-12);
          if (score > bestS) {
            bestS = score;
            bestFull = c;
          }
        }
        pos = bestFull;
      }
    }
    positions[k] = pos - pad;
    prev = pos;
  }
  return { sampleRate, factor, inputLength: input.length, positions };
}

/** Builds the stretched track from a plan computed on this track or on a mix containing it. */
export function applyStretch(
  input: Float32Array,
  plan: StretchPlan,
  opts: StretchOptions = {},
): Float32Array {
  const g = geometry(plan.inputLength, plan.sampleRate, plan.factor, opts);
  const { n, hs, pad } = g;
  const x = padded(input, g, plan.inputLength);
  const out = new Float32Array(g.outLen + n);
  const win = new Float32Array(n);
  for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  for (let k = 0; k < plan.positions.length; k++) {
    const pos = plan.positions[k]! + pad;
    const o = k * hs;
    const m = Math.min(n, out.length - o);
    for (let i = 0; i < m; i++) out[o + i] = out[o + i]! + x[pos + i]! * win[i]!;
  }
  // The first half-frame only got the rising half of one window: restore its gain.
  for (let i = 0; i < hs; i++) out[i] = win[i]! > 0.05 ? out[i]! / win[i]! : out[i]!;
  return out.slice(0, g.outLen);
}

/**
 * Stretches `input` so it lasts `factor` times as long (factor > 1 = slower), keeping pitch.
 */
export function timeStretch(
  input: Float32Array,
  sampleRate: number,
  factor: number,
  opts: StretchOptions = {},
): Float32Array {
  if (Math.abs(factor - 1) < 1e-6) return input.slice();
  return applyStretch(input, stretchPlan(input, sampleRate, factor, opts), opts);
}
