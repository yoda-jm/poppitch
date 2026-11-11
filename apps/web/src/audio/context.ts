/** Single AudioContext for the app; created/resumed only inside user gestures. */
let ctx: AudioContext | null = null;

export function getAudioContext(): AudioContext {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: "interactive" });
  }
  return ctx;
}

export async function resumeAudio(): Promise<AudioContext> {
  const c = getAudioContext();
  if (c.state !== "running") await c.resume();
  return c;
}

export function hasAudioContext(): boolean {
  return ctx !== null;
}

/** Best estimate of the output latency in seconds (hint only, see 03 §3). */
export function outputLatencyEstimate(c: AudioContext): number {
  const ol = (c as AudioContext & { outputLatency?: number }).outputLatency;
  return (typeof ol === "number" && ol > 0 ? ol : 0) + (c.baseLatency || 0);
}

/**
 * Context time of the audio currently reaching the speakers/headphones, using
 * getOutputTimestamp() where available (03 §2).
 */
export function heardContextTime(c: AudioContext): number {
  const ts = c.getOutputTimestamp?.();
  if (
    ts &&
    typeof ts.contextTime === "number" &&
    typeof ts.performanceTime === "number" &&
    ts.performanceTime > 0
  ) {
    return ts.contextTime + (performance.now() - ts.performanceTime) / 1000;
  }
  return c.currentTime - outputLatencyEstimate(c);
}
