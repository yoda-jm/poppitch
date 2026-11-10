export const DEFAULT_A4 = 440;

export function midiToHz(midi: number, a4 = DEFAULT_A4): number {
  return a4 * Math.pow(2, (midi - 69) / 12);
}

export function hzToMidi(hz: number, a4 = DEFAULT_A4): number {
  return 69 + 12 * Math.log2(hz / a4);
}

/** cents = 1200 * log2(f / fTarget) */
export function centsBetween(hz: number, targetHz: number): number {
  return 1200 * Math.log2(hz / targetHz);
}

const NAMES_SHARP = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const NAMES_FLAT = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"];

export function midiName(midi: number, preferFlats = false): string {
  const m = Math.round(midi);
  const names = preferFlats ? NAMES_FLAT : NAMES_SHARP;
  return `${names[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
}

export function dbFromRms(rms: number): number {
  return rms > 0 ? 20 * Math.log10(rms) : -Infinity;
}

export function rms(x: ArrayLike<number>, from = 0, to = x.length): number {
  let s = 0;
  for (let i = from; i < to; i++) {
    const v = x[i]!;
    s += v * v;
  }
  return Math.sqrt(s / Math.max(1, to - from));
}
