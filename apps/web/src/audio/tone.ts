/**
 * A short piano-like reference tone (additive synthesis): the first note given before a take,
 * and the keys of the highway's keyboard. No sample to download, tuned to the song's A4.
 */

/** Partials (harmonic number, relative level, decay time in seconds): brighter attack, warm tail. */
const PARTIALS: readonly [number, number, number][] = [
  [1, 1, 3.2],
  [2, 0.45, 2.2],
  [3, 0.22, 1.5],
  [4, 0.12, 1.1],
  [5, 0.06, 0.8],
  [6, 0.03, 0.6],
];

/**
 * Close to a sung part of the published renders (peak ≈ −13 dB, held ≈ −26 dB RMS), so the
 * note given is no louder than the guide voice.
 */
const DEFAULT_LEVEL = 0.12;

export function midiToHz(midi: number, a4Hz = 440): number {
  return a4Hz * 2 ** ((midi - 69) / 12);
}

/**
 * Plays `pitches` (MIDI numbers) together from context time `when`, held `hold` seconds then
 * released. Returns the context time at which the sound has died out, and a way to cut it.
 */
export function playTone(
  ctx: BaseAudioContext,
  dest: AudioNode,
  pitches: readonly number[],
  opts: { when?: number; hold?: number; a4Hz?: number; level?: number } = {},
): { end: number; stop: () => void } {
  const t0 = Math.max(ctx.currentTime, opts.when ?? ctx.currentTime);
  const hold = opts.hold ?? 1;
  const release = 0.25;
  const end = t0 + hold + release;
  if (!pitches.length) return { end: t0, stop: () => {} };
  const level = (opts.level ?? DEFAULT_LEVEL) / Math.sqrt(pitches.length);
  const out = ctx.createGain();
  out.gain.setValueAtTime(0, t0);
  out.gain.linearRampToValueAtTime(level, t0 + 0.006);
  out.gain.setValueAtTime(level, t0 + hold);
  out.gain.setTargetAtTime(0, t0 + hold, release / 4);
  out.connect(dest);
  const oscs: OscillatorNode[] = [];
  for (const m of pitches) {
    const f = midiToHz(m, opts.a4Hz);
    for (const [h, a, decay] of PARTIALS) {
      if (f * h > ctx.sampleRate / 2.2) continue;
      const o = ctx.createOscillator();
      o.frequency.value = f * h;
      const g = ctx.createGain();
      // Each partial decays towards a sustain floor, so a held note stays audible (and in tune).
      const floor = a * 0.5;
      g.gain.setValueAtTime(a, t0);
      g.gain.setTargetAtTime(floor, t0 + 0.01, decay / 3);
      o.connect(g);
      g.connect(out);
      o.start(t0);
      o.stop(end + 0.05);
      oscs.push(o);
    }
  }
  if (oscs[0]) oscs[0].onended = () => out.disconnect();
  const stop = () => {
    const now = ctx.currentTime;
    out.gain.cancelScheduledValues(now);
    out.gain.setTargetAtTime(0, now, 0.015);
    for (const o of oscs) {
      try {
        o.stop(now + 0.1);
      } catch {
        // already stopped
      }
    }
  };
  return { end, stop };
}
