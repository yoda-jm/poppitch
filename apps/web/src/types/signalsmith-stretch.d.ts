// Types for the parts of signalsmith-stretch (Web Audio release) that PopPitch uses.
declare module "signalsmith-stretch" {
  export interface StretchSchedule {
    /** Audio context time of this change (s). */
    output?: number;
    active?: boolean;
    /** Position in the input buffers (s). */
    input?: number;
    /** Playback rate, e.g. 0.5 = half speed. */
    rate?: number;
    semitones?: number;
  }
  export interface StretchNode extends AudioWorkletNode {
    schedule(change: StretchSchedule): void;
    start(when?: number): void;
    stop(when?: number): void;
    /** Appends one typed array per channel; resolves to the new input end time (s). */
    addBuffers(buffers: Float32Array[]): Promise<number>;
    dropBuffers(toSeconds?: number): Promise<unknown>;
    latency(): number;
  }
  export default function SignalsmithStretch(
    context: BaseAudioContext,
    options?: AudioWorkletNodeOptions,
  ): Promise<StretchNode>;
}
