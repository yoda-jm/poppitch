/** Microphone capture through an AudioWorklet (I05). */
export interface MicInfo {
  deviceId: string;
  label: string;
  settings: MediaTrackSettings;
  /** Processing flags the browser did not turn off as requested. */
  forcedOn: string[];
  bluetooth: boolean;
  /** The remembered mic was not found and no mic of the same name either: the default mic is open. */
  missing: boolean;
  /** The remembered mic had a new id (the browser renews them): found again by its name. */
  recovered: boolean;
}

export type ChunkHandler = (firstFrame: number, samples: Float32Array) => void;

const BLUETOOTH = /bluetooth|airpods|hands-?free|headset \(bt\)|\bbt\b|buds/i;

const workletLoaded: WeakSet<AudioContext> = new WeakSet();

export class MicCapture {
  readonly ctx: AudioContext;
  readonly stream: MediaStream;
  readonly info: MicInfo;
  private readonly source: MediaStreamAudioSourceNode;
  private readonly node: AudioWorkletNode;
  private readonly sink: GainNode;
  private handlers = new Set<ChunkHandler>();
  private peak = 0;

  private constructor(ctx: AudioContext, stream: MediaStream, info: MicInfo) {
    this.ctx = ctx;
    this.stream = stream;
    this.info = info;
    this.source = ctx.createMediaStreamSource(stream);
    this.node = new AudioWorkletNode(ctx, "capture-processor", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 1,
      channelCountMode: "explicit",
    });
    this.sink = ctx.createGain();
    this.sink.gain.value = 0;
    this.source.connect(this.node);
    this.node.connect(this.sink);
    this.sink.connect(ctx.destination);
    this.node.port.onmessage = (e: MessageEvent<{ firstFrame: number; samples: Float32Array }>) => {
      const { firstFrame, samples } = e.data;
      for (let i = 0; i < samples.length; i++) {
        const a = Math.abs(samples[i]!);
        if (a > this.peak) this.peak = a;
      }
      for (const h of this.handlers) h(firstFrame, samples);
    };
  }

  static async open(
    ctx: AudioContext,
    deviceId: string | null,
    label: string | null = null,
  ): Promise<MicCapture> {
    if (!window.isSecureContext) throw new MicError("insecure");
    if (!navigator.mediaDevices?.getUserMedia) throw new MicError("unsupported");
    if (!workletLoaded.has(ctx)) {
      await ctx.audioWorklet.addModule("/capture-worklet.js");
      workletLoaded.add(ctx);
    }
    const audioSession = (navigator as Navigator & { audioSession?: { type: string } })
      .audioSession;
    if (audioSession) {
      try {
        audioSession.type = "play-and-record";
      } catch {
        // ignore
      }
    }
    const constraints: MediaTrackConstraints = {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 1,
    };
    if (deviceId) constraints.deviceId = { exact: deviceId };
    let stream: MediaStream;
    let missing = false;
    let recovered = false;
    const gum = (c: MediaTrackConstraints) => navigator.mediaDevices.getUserMedia({ audio: c });
    try {
      try {
        stream = await gum(constraints);
      } catch (e) {
        // A remembered mic whose id no longer exists (the browser renews ids, e.g. after a reset of
        // the site's permissions or data, or the mic is unplugged): open the default mic (this also
        // gets the permission, so names are visible), then look for a mic of the same name.
        const name = e instanceof DOMException ? e.name : "";
        if (!deviceId || (name !== "NotFoundError" && name !== "OverconstrainedError")) throw e;
        delete constraints.deviceId;
        stream = await gum(constraints);
        missing = true;
        if (label) {
          const same = (await navigator.mediaDevices.enumerateDevices()).find(
            (d) => d.kind === "audioinput" && d.label === label && d.deviceId !== "default",
          );
          if (same) {
            try {
              const s = await gum({ ...constraints, deviceId: { exact: same.deviceId } });
              stream.getTracks().forEach((t) => t.stop());
              stream = s;
              missing = false;
              recovered = true;
            } catch {
              // keep the default mic
            }
          }
        }
      }
    } catch (e) {
      const name = e instanceof DOMException ? e.name : "";
      if (name === "NotAllowedError" || name === "SecurityError") throw new MicError("denied");
      if (name === "NotFoundError" || name === "OverconstrainedError")
        throw new MicError("notFound");
      throw new MicError("other", e instanceof Error ? e.message : String(e));
    }
    const track = stream.getAudioTracks()[0]!;
    const settings = track.getSettings();
    const forcedOn: string[] = [];
    if (settings.echoCancellation) forcedOn.push("echoCancellation");
    if (settings.noiseSuppression) forcedOn.push("noiseSuppression");
    if (settings.autoGainControl) forcedOn.push("autoGainControl");
    const info: MicInfo = {
      deviceId: settings.deviceId ?? "",
      label: track.label,
      settings,
      forcedOn,
      bluetooth: BLUETOOTH.test(track.label),
      missing,
      recovered,
    };
    return new MicCapture(ctx, stream, info);
  }

  onChunk(h: ChunkHandler): () => void {
    this.handlers.add(h);
    return () => this.handlers.delete(h);
  }

  /** Peak since last call (0–1). */
  takePeak(): number {
    const p = this.peak;
    this.peak = 0;
    return p;
  }

  /** Input latency hint from the track settings, seconds (Chrome only). */
  get inputLatencyHint(): number {
    const l = (this.info.settings as MediaTrackSettings & { latency?: number }).latency;
    return typeof l === "number" && l > 0 ? l : 0;
  }

  close(): void {
    this.node.port.postMessage("stop");
    this.handlers.clear();
    this.source.disconnect();
    this.node.disconnect();
    this.sink.disconnect();
    for (const t of this.stream.getTracks()) t.stop();
  }
}

export class MicError extends Error {
  constructor(
    readonly kind: "insecure" | "unsupported" | "denied" | "notFound" | "other",
    detail = "",
  ) {
    super(detail || kind);
  }
}

export async function listInputs(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput");
}

export function isBluetoothLabel(label: string): boolean {
  return BLUETOOTH.test(label);
}

/** Records chunks into one contiguous buffer, remembering the first frame index. */
export class Recorder {
  private chunks: Float32Array[] = [];
  firstFrame = -1;
  private expected = -1;
  gaps = 0;
  length = 0;

  push(firstFrame: number, samples: Float32Array): void {
    if (samples.length === 0) return; // detached buffer: never record it as a gap
    if (this.firstFrame < 0) {
      this.firstFrame = firstFrame;
      this.expected = firstFrame;
    }
    if (firstFrame !== this.expected) {
      // Fill gaps with silence to keep the time base exact.
      const gap = firstFrame - this.expected;
      if (gap > 0 && gap < 48000 * 5) {
        this.chunks.push(new Float32Array(gap));
        this.length += gap;
      }
      this.gaps++;
    }
    this.chunks.push(samples.slice());
    this.length += samples.length;
    this.expected = firstFrame + samples.length;
  }

  toBuffer(): Float32Array {
    const out = new Float32Array(this.length);
    let o = 0;
    for (const c of this.chunks) {
      out.set(c, o);
      o += c.length;
    }
    return out;
  }
}
