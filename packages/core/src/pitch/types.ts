/** One pitch observation. `t` is in seconds relative to the first sample fed to the detector. */
export interface PitchFrame {
  t: number;
  f0Hz: number | null;
  confidence: number;
  rmsDb: number;
}

export interface DetectorOptions {
  sampleRate: number;
  /** Lowest fundamental searched (Hz). */
  minHz: number;
  /** Highest fundamental searched (Hz). */
  maxHz: number;
}

/**
 * Streaming pitch detector (I05-R1). Feed arbitrary-sized chunks; get frames
 * at the detector's own hop. Implementations keep state between calls.
 */
export interface PitchDetector {
  readonly name: string;
  /** Hop between frames, in seconds. */
  readonly hopSeconds: number;
  /** Analysis window, in seconds (resolution of onsets). */
  readonly windowSeconds: number;
  process(samples: Float32Array): PitchFrame[];
  reset(): void;
}

/** Search range for a part: its range ± margin semitones (I05-R1). The default margin keeps octave errors detectable. */
export function rangeForPart(
  range: { minMidi: number; maxMidi: number } | null,
  a4 = 440,
  marginSemitones = 13,
): { minHz: number; maxHz: number } {
  const lo = (range?.minMidi ?? 36) - marginSemitones;
  const hi = (range?.maxMidi ?? 84) + marginSemitones;
  return {
    minHz: Math.max(45, a4 * Math.pow(2, (lo - 69) / 12)),
    maxHz: Math.min(2000, a4 * Math.pow(2, (hi - 69) / 12)),
  };
}

/** Runs a detector over a whole buffer. */
export function detectAll(
  detector: PitchDetector,
  samples: Float32Array,
  chunk = 4096,
): PitchFrame[] {
  detector.reset();
  const out: PitchFrame[] = [];
  for (let i = 0; i < samples.length; i += chunk) {
    const frames = detector.process(samples.subarray(i, Math.min(samples.length, i + chunk)));
    for (const f of frames) out.push(f);
  }
  return out;
}
