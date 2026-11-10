/**
 * First onset of an audio buffer: first sample whose absolute value exceeds
 * `ratio` of the buffer's peak. Used identically by the importer (on the
 * uncompressed render) and by the app (on the decoded file), so that the
 * difference is the codec/decoder delay (I03).
 */
export function firstOnsetSeconds(
  samples: Float32Array,
  sampleRate: number,
  ratio = 0.05,
): number | null {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]!);
    if (a > peak) peak = a;
  }
  if (peak < 1e-4) return null;
  const th = peak * ratio;
  for (let i = 0; i < samples.length; i++) {
    if (Math.abs(samples[i]!) >= th) return i / sampleRate;
  }
  return null;
}
