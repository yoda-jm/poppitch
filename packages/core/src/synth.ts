/** Deterministic test-signal generation (I06 synthetic suite, e2e fake mic). */

export interface VoiceSegment {
  /** Start time in seconds. */
  start: number;
  /** End time in seconds. */
  end: number;
  /** Pitch contour in fractional MIDI as a function of time since segment start (seconds). */
  midi: (t: number) => number;
  /** Linear amplitude (peak of the fundamental-dominated waveform), default 0.3. */
  amp?: number;
}

export interface VoiceOptions {
  sampleRate: number;
  duration: number;
  segments: VoiceSegment[];
  a4?: number;
  /** Number of harmonics (default 12). */
  harmonics?: number;
  /** Spectral tilt exponent: harmonic h has amplitude 1/h^tilt (default 1.1). */
  tilt?: number;
  /** Boost harmonic 2 (rich low male voices), default 1. */
  secondHarmonicGain?: number;
  /** White-noise level (linear RMS), default 0. */
  noise?: number;
  /** Attack/release ramp in seconds, default 0.012. */
  ramp?: number;
  seed?: number;
}

/** Small deterministic PRNG (mulberry32). */
export function prng(seed = 1): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function renderVoice(o: VoiceOptions): Float32Array {
  const sr = o.sampleRate;
  const a4 = o.a4 ?? 440;
  const H = o.harmonics ?? 12;
  const tilt = o.tilt ?? 1.1;
  const out = new Float32Array(Math.ceil(o.duration * sr));
  const ramp = o.ramp ?? 0.012;
  const rand = prng(o.seed ?? 7);
  const gains: number[] = [];
  let norm = 0;
  for (let h = 1; h <= H; h++) {
    let g = 1 / Math.pow(h, tilt);
    if (h === 2) g *= o.secondHarmonicGain ?? 1;
    gains.push(g);
    norm += g;
  }
  for (const seg of o.segments) {
    const amp = seg.amp ?? 0.3;
    const i0 = Math.max(0, Math.round(seg.start * sr));
    const i1 = Math.min(out.length, Math.round(seg.end * sr));
    let phase = 0;
    for (let i = i0; i < i1; i++) {
      const t = (i - i0) / sr;
      const f = a4 * Math.pow(2, (seg.midi(t) - 69) / 12);
      phase += (2 * Math.PI * f) / sr;
      let s = 0;
      for (let h = 1; h <= H; h++) {
        if (f * h > sr / 2 - 500) break;
        s += gains[h - 1]! * Math.sin(h * phase);
      }
      const env = Math.min(1, t / ramp, (i1 - i) / sr / ramp);
      out[i] = out[i]! + (amp * env * s) / norm;
    }
  }
  if (o.noise) {
    for (let i = 0; i < out.length; i++)
      out[i] = out[i]! + o.noise * (rand() * 2 - 1) * Math.sqrt(3);
  }
  return out;
}

/** Adds a burst of white noise (consonant-like) at [start, end]. */
export function addNoiseBurst(
  x: Float32Array,
  sr: number,
  start: number,
  end: number,
  level: number,
  seed = 3,
): void {
  const rand = prng(seed);
  for (let i = Math.round(start * sr); i < Math.min(x.length, Math.round(end * sr)); i++) {
    x[i] = x[i]! + level * (rand() * 2 - 1);
  }
}

export function mix(a: Float32Array, b: Float32Array, gainB = 1): Float32Array {
  const out = new Float32Array(Math.max(a.length, b.length));
  out.set(a);
  for (let i = 0; i < b.length; i++) out[i] = out[i]! + gainB * b[i]!;
  return out;
}

export function clip(x: Float32Array, limit: number): Float32Array {
  return x.map((v) => (v > limit ? limit : v < -limit ? -limit : v));
}

/** Short click (decaying 2 kHz burst), used for metronome tests and calibration fixtures. */
export function renderClick(sr: number, duration = 0.03, freq = 2000): Float32Array {
  const n = Math.round(duration * sr);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    out[i] = Math.sin(2 * Math.PI * freq * t) * Math.exp(-t * 150);
  }
  return out;
}

/** Encodes mono float samples as a 16-bit PCM WAV file. */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const data = samples.length * 2;
  const buf = new ArrayBuffer(44 + data);
  const v = new DataView(buf);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, "RIFF");
  v.setUint32(4, 36 + data, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, data, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buf);
}

/** Decodes a 16-bit PCM WAV (mono or stereo, downmixed) to float samples. */
export function decodeWav(bytes: Uint8Array): { samples: Float32Array; sampleRate: number } {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 12;
  let channels = 1;
  let sampleRate = 44100;
  let bits = 16;
  while (p + 8 <= bytes.length) {
    const id = String.fromCharCode(bytes[p]!, bytes[p + 1]!, bytes[p + 2]!, bytes[p + 3]!);
    const size = v.getUint32(p + 4, true);
    if (id === "fmt ") {
      channels = v.getUint16(p + 10, true);
      sampleRate = v.getUint32(p + 12, true);
      bits = v.getUint16(p + 22, true);
    } else if (id === "data") {
      if (bits !== 16) throw new Error(`Unsupported WAV bit depth ${bits}`);
      const frames = Math.floor(size / (2 * channels));
      const out = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let s = 0;
        for (let c = 0; c < channels; c++) s += v.getInt16(p + 8 + (i * channels + c) * 2, true);
        out[i] = s / channels / 32768;
      }
      return { samples: out, sampleRate };
    }
    p += 8 + size + (size % 2);
  }
  throw new Error("WAV without data chunk");
}
