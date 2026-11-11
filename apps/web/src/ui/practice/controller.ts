/**
 * Practice session logic outside React: playback, mic, live trace (latency compensated),
 * recording and offline analysis (I04–I07).
 */
import type { Note } from "@poppitch/schema";
import {
  contextTimeAt,
  hzToMidi,
  rangeForPart,
  thresholdsFor,
  centreAtEnd,
  type Segment,
  type Strictness,
} from "@poppitch/core";
import {
  getAudioContext,
  heardContextTime,
  outputLatencyEstimate,
  resumeAudio,
} from "../../audio/context";
import type { LoadedSong } from "../../audio/loader";
import { MicCapture, MicError, Recorder } from "../../audio/mic";
import { Player } from "../../audio/player";
import {
  emptyProfile,
  isCalibrated,
  latencyMs,
  loadProfile,
  type CalibrationProfile,
} from "../../calibration/profile";
import type { TracePoint } from "../../render/highway";
import type { AnalyzeOut, AnalyzeRequest, PitchOut, SegmentAnalysis } from "../../workers/protocol";
import { getSettings } from "../../app/settings";

export type Mode = "idle" | "listen" | "check";

export interface Snapshot {
  mode: Mode;
  playing: boolean;
  micOn: boolean;
  micError: MicError["kind"] | null;
  micLabel: string;
  micForcedOn: string[];
  micBluetooth: boolean;
  level: number;
  analyzing: number | null;
  results: SegmentAnalysis[] | null;
  resultsError: string | null;
  calibrated: boolean;
  latencyMs: number;
  latencySource: "measured" | "estimated";
  ownGuideWarning: boolean;
  recordingSeconds: number;
  version: number;
}

const LIVE_KEEP_SECONDS = 40;

export class PracticeController {
  readonly song: LoadedSong;
  readonly notes: readonly Note[];
  readonly player: Player;
  readonly ctx: AudioContext;
  private mic: MicCapture | null = null;
  private pitchWorker: Worker | null = null;
  private analysisWorker: Worker | null = null;
  private profile: CalibrationProfile | null = null;
  private unsubMic: (() => void) | null = null;
  private recorder: Recorder | null = null;
  private recSegments: Segment[] = [];
  private recRange: { from: number; to: number } = { from: 0, to: 0 };
  private stopTimer: number | null = null;
  private levelTimer: number | null = null;
  private wakeLock: { release: () => Promise<void> } | null = null;
  /** Recorded PCM of the last take (kept in memory for replay). */
  lastTake: {
    pcm: Float32Array;
    firstFrame: number;
    sampleRate: number;
    segments: Segment[];
    latency: number;
    range: { from: number; to: number };
  } | null = null;
  live: TracePoint[] = [];
  lit = new Map<string, number>();
  private litFrames = new Map<string, number>();
  private listeners = new Set<() => void>();
  private snap: Snapshot;
  private replaySource: AudioBufferSourceNode | null = null;
  private hopGuess = 1 / 240;

  constructor(song: LoadedSong) {
    this.song = song;
    this.notes = song.timeline.notes;
    this.ctx = getAudioContext();
    this.player = new Player(
      this.ctx,
      { part: song.part, minus: song.minus },
      song.manifest.beats,
      song.manifest.durationSeconds,
    );
    this.snap = {
      mode: "idle",
      playing: false,
      micOn: false,
      micError: null,
      micLabel: "",
      micForcedOn: [],
      micBluetooth: false,
      level: 0,
      analyzing: null,
      results: null,
      resultsError: null,
      calibrated: false,
      latencyMs: 0,
      latencySource: "estimated",
      ownGuideWarning: false,
      recordingSeconds: 0,
      version: 0,
    };
    this.player.onSegment = () => {
      // Fresh trace for each play/loop iteration.
      this.live = [];
      this.lit.clear();
      this.litFrames.clear();
    };
    this.player.onStop = (_p, reason) => {
      this.releaseWakeLock();
      this.stopReplay();
      if (this.snap.mode === "check") this.finishRecording();
      this.set({ playing: false, mode: this.snap.mode === "check" ? "idle" : "idle" });
      void reason;
    };
    this.applyVolumes();
  }

  // ---- subscription ----
  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
  get snapshot(): Snapshot {
    return this.snap;
  }
  private set(patch: Partial<Snapshot>): void {
    this.snap = { ...this.snap, ...patch, version: this.snap.version + 1 };
    for (const l of this.listeners) l();
  }

  // ---- latency ----
  get latencySeconds(): number {
    if (this.profile) return latencyMs(this.profile) / 1000;
    const hint = outputLatencyEstimate(this.ctx) + (this.mic?.inputLatencyHint ?? 0);
    return hint;
  }
  get avOffsetSeconds(): number {
    return (this.profile?.avOffsetMs ?? 0) / 1000;
  }

  private async refreshProfile(): Promise<void> {
    if (!this.mic) return;
    const p = await loadProfile(this.mic.info.deviceId, this.ctx.sampleRate);
    this.profile = p;
    this.set({
      calibrated: isCalibrated(p),
      latencyMs: this.latencySeconds * 1000,
      latencySource: p && p.roundTrip ? "measured" : "estimated",
    });
  }

  /** Builds a minimal "estimated" profile for display when none exists. */
  estimatedProfile(): CalibrationProfile | null {
    if (!this.mic) return null;
    return emptyProfile(
      this.mic.info.deviceId,
      this.mic.info.label,
      this.ctx.sampleRate,
      this.latencySeconds * 1000,
      this.mic.info.bluetooth,
    );
  }

  // ---- volumes ----
  applyVolumes(): void {
    const s = getSettings();
    const partVol = this.snap.mode === "check" && !this.snap.ownGuideWarning ? 0 : s.partVolume;
    this.player.setVolumes(partVol, s.othersVolume, s.metronomeVolume);
    this.player.setMetronome(s.metronome);
  }

  /** In Check mode, re-enabling the own guide is allowed with a warning (I05). */
  setOwnGuideDuringCheck(on: boolean): void {
    this.set({ ownGuideWarning: on });
    this.applyVolumes();
  }

  // ---- mic ----
  async openMic(): Promise<boolean> {
    if (this.mic) return true;
    await resumeAudio();
    try {
      this.mic = await MicCapture.open(this.ctx, getSettings().inputDeviceId);
    } catch (e) {
      this.set({ micError: e instanceof MicError ? e.kind : "other" });
      return false;
    }
    const part = this.song.manifest.parts.find((p) => p.id === this.song.partId);
    const range = rangeForPart(part?.range ?? null, this.song.manifest.tuningA4Hz);
    this.pitchWorker = new Worker(new URL("../../workers/pitch.worker.ts", import.meta.url), {
      type: "module",
    });
    this.pitchWorker.postMessage({ type: "config", sampleRate: this.ctx.sampleRate, ...range });
    this.pitchWorker.onmessage = (e: MessageEvent<PitchOut>) => this.onLiveFrames(e.data);
    this.analysisWorker ??= this.createAnalysisWorker();
    this.unsubMic = this.mic.onChunk((firstFrame, samples) => {
      // Transfer a copy: other handlers (the recorder) still need the original chunk.
      const copy = samples.slice();
      this.pitchWorker?.postMessage({ type: "chunk", firstFrame, samples: copy }, [copy.buffer]);
    });
    this.levelTimer = window.setInterval(() => {
      const pk = this.mic?.takePeak() ?? 0;
      this.set({ level: pk });
    }, 120);
    navigator.mediaDevices?.addEventListener?.("devicechange", this.onDeviceChange);
    this.set({
      micOn: true,
      micError: null,
      micLabel: this.mic.info.label,
      micForcedOn: this.mic.info.forcedOn,
      micBluetooth: this.mic.info.bluetooth,
    });
    await this.refreshProfile();
    return true;
  }

  private onDeviceChange = async () => {
    if (!this.mic) return;
    const devices = await navigator.mediaDevices.enumerateDevices();
    if (!devices.some((d) => d.kind === "audioinput" && d.deviceId === this.mic!.info.deviceId)) {
      this.closeMic();
      this.set({ micError: "notFound" });
    } else {
      await this.refreshProfile();
    }
  };

  closeMic(): void {
    if (this.snap.mode === "check") this.stop();
    this.unsubMic?.();
    this.unsubMic = null;
    this.mic?.close();
    this.mic = null;
    this.pitchWorker?.terminate();
    this.pitchWorker = null;
    if (this.levelTimer !== null) window.clearInterval(this.levelTimer);
    this.levelTimer = null;
    navigator.mediaDevices?.removeEventListener?.("devicechange", this.onDeviceChange);
    this.set({ micOn: false, level: 0 });
  }

  private onLiveFrames(m: PitchOut): void {
    const lat = this.latencySeconds;
    const st = getSettings();
    const tol = thresholdsFor(st.strictness, st.pitchToleranceCommas).sustainInTuneCents;
    const a4 = this.song.manifest.tuningA4Hz;
    const now = this.displayNow();
    for (const f of m.frames) {
      const heard = f.c - lat;
      const t = this.player.playing ? this.player.perfAt(heard) : now;
      const voiced = f.f0 !== null && f.conf >= 0.35;
      const midi = voiced ? hzToMidi(f.f0!, a4) : NaN;
      const last = this.live[this.live.length - 1];
      if (last && t > last.t)
        this.hopGuess = this.hopGuess * 0.95 + Math.min(0.02, t - last.t) * 0.05;
      this.live.push({ t, midi, conf: f.conf, db: f.db });
      if (this.player.playing && voiced && f.conf >= 0.5) {
        const n = this.noteAt(t);
        // Judge the perceived pitch (vibrato averaged out), as the report does.
        const centre = centreAtEnd(this.live);
        if (n && !Number.isNaN(centre)) {
          let best = Infinity;
          for (const p of n.pitches) best = Math.min(best, Math.abs((centre - p) * 100));
          if (best <= tol) {
            const k = (this.litFrames.get(n.id) ?? 0) + 1;
            this.litFrames.set(n.id, k);
            this.lit.set(
              n.id,
              Math.min(1, (k * this.hopGuess) / Math.max(0.05, n.endSeconds - n.startSeconds)),
            );
          }
        }
      }
    }
    // Keep memory bounded.
    if (this.live.length > 20000) {
      const cut = this.live[this.live.length - 1]!.t - LIVE_KEEP_SECONDS;
      let i = 0;
      while (i < this.live.length && this.live[i]!.t < cut) i++;
      this.live = this.live.slice(i);
    }
  }

  noteAt(t: number): Note | null {
    const ns = this.notes;
    let lo = 0;
    let hi = ns.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (ns[mid]!.endSeconds < t) lo = mid + 1;
      else hi = mid;
    }
    const n = ns[lo];
    return n && n.startSeconds <= t ? n : null;
  }

  /** Performance time at the playhead: what is being heard now, minus the A/V offset (D14). */
  displayNow(): number {
    if (!this.player.playing) return this.player.position;
    return this.player.perfAt(heardContextTime(this.ctx)) - this.avOffsetSeconds;
  }

  // ---- transport ----
  async play(
    mode: "listen" | "check",
    range: { from: number; to: number },
    loop: boolean,
  ): Promise<void> {
    await resumeAudio();
    if (mode === "check") {
      if (!(await this.openMic())) return;
      this.set({ results: null, resultsError: null });
    }
    this.stopReplay();
    this.set({ mode, ownGuideWarning: false });
    this.applyVolumes();
    const s = getSettings();
    const from =
      this.player.position > range.from &&
      this.player.position < range.to - 0.5 &&
      mode === "listen"
        ? this.player.position
        : range.from;
    if (mode === "check") {
      this.recorder = new Recorder();
      this.recSegments = [];
      this.recRange = range;
      const rec = this.recorder;
      this.unsubRecorder?.();
      this.unsubRecorder = this.mic!.onChunk((ff, samples) => rec.push(ff, samples));
      this.player.onSegment = (seg) => {
        this.live = [];
        this.lit.clear();
        this.litFrames.clear();
        this.recSegments.push(seg);
      };
    } else {
      this.player.onSegment = () => {
        this.live = [];
        this.lit.clear();
        this.litFrames.clear();
      };
    }
    this.player.play({
      from: mode === "check" ? range.from : from,
      countInBars: s.countInBars,
      loop: loop ? { a: range.from, b: range.to } : null,
      until: range.to,
    });
    this.set({ playing: true });
    void this.acquireWakeLock();
    if (mode === "check") {
      const t0 = performance.now();
      this.recTimer = window.setInterval(
        () => this.set({ recordingSeconds: (performance.now() - t0) / 1000 }),
        500,
      );
    }
  }

  private unsubRecorder: (() => void) | null = null;
  private recTimer: number | null = null;

  stop(): void {
    this.player.stop("user");
  }

  seek(p: number): void {
    if (this.player.playing) return;
    this.player.seek(p);
    this.set({});
  }

  private finishRecording(): void {
    if (this.recTimer !== null) window.clearInterval(this.recTimer);
    this.recTimer = null;
    const rec = this.recorder;
    if (!rec) return;
    // Keep capturing a short tail so the last notes (delayed by latency) are complete.
    const tail = this.latencySeconds + 0.4;
    if (this.stopTimer !== null) window.clearTimeout(this.stopTimer);
    this.stopTimer = window.setTimeout(() => {
      this.unsubRecorder?.();
      this.unsubRecorder = null;
      this.recorder = null;
      if (rec.length < this.ctx.sampleRate * 0.5 || !this.recSegments.length) {
        this.set({ resultsError: "tooShort" });
        return;
      }
      this.analyze(rec);
    }, tail * 1000);
  }

  private analyze(rec: Recorder): void {
    const pcm = rec.toBuffer();
    const segments = [...this.recSegments];
    const part = this.song.manifest.parts.find((p) => p.id === this.song.partId);
    const range = rangeForPart(part?.range ?? null, this.song.manifest.tuningA4Hz);
    const latency = this.latencySeconds;
    this.lastTake = {
      pcm,
      firstFrame: rec.firstFrame,
      sampleRate: this.ctx.sampleRate,
      segments,
      latency,
      range: this.recRange,
    };
    const req: AnalyzeRequest = {
      type: "analyze",
      pcm: pcm.slice(),
      firstFrame: rec.firstFrame,
      sampleRate: this.ctx.sampleRate,
      segments,
      rangeEnd: this.recRange.to,
      latencySeconds: latency,
      calibrated: isCalibrated(this.profile),
      notes: this.notes.map((n) => ({
        id: n.id,
        startSeconds: n.startSeconds,
        endSeconds: n.endSeconds,
        pitches: n.pitches,
        flags: n.flags,
      })),
      phrases: this.song.timeline.phrases,
      thresholds: thresholdsFor(
        getSettings().strictness as Strictness,
        getSettings().pitchToleranceCommas,
      ),
      tuningA4Hz: this.song.manifest.tuningA4Hz,
      noiseFloorDb: this.profile?.input?.noiseFloorDb ?? null,
      minHz: range.minHz,
      maxHz: range.maxHz,
    };
    this.analysisWorker ??= this.createAnalysisWorker();
    this.set({ analyzing: 0 });
    this.analysisWorker.onmessage = (e: MessageEvent<AnalyzeOut>) => {
      const m = e.data;
      if (m.type === "progress") this.set({ analyzing: m.done });
      else if (m.type === "result") {
        this.set({ analyzing: null, results: m.segments });
      } else {
        this.set({ analyzing: null, resultsError: m.message });
      }
    };
    this.analysisWorker.postMessage(req, [req.pcm.buffer]);
  }

  /** Workers are created before any take so nothing is fetched while recording (I06-R5). */
  private createAnalysisWorker(): Worker {
    return new Worker(new URL("../../workers/analysis.worker.ts", import.meta.url), {
      type: "module",
    });
  }

  /** Replays a region with the recorded voice and the other parts (I06). */
  async replay(from: number, to: number, withVoice = true): Promise<void> {
    const take = this.lastTake;
    await resumeAudio();
    this.stopReplay();
    this.set({ mode: "listen" });
    const s = getSettings();
    this.player.setVolumes(0, s.othersVolume, 0);
    this.player.onSegment = () => {
      this.live = [];
    };
    const seg = this.player.play({
      from: Math.max(0, from),
      countInBars: 0,
      loop: null,
      until: to,
    });
    this.set({ playing: true });
    if (withVoice && take) {
      const src = this.voiceSourceFor(take, seg);
      if (src) this.replaySource = src;
    }
  }

  private voiceSourceFor(
    take: NonNullable<PracticeController["lastTake"]>,
    seg: Segment,
  ): AudioBufferSourceNode | null {
    // Which recorded segment covers seg.p0?
    let rs = take.segments[0];
    for (const x of take.segments) if (x.p0 <= seg.p0 + 1e-6) rs = x;
    if (!rs) return null;
    const buf = this.ctx.createBuffer(1, take.pcm.length, take.sampleRate);
    buf.copyToChannel(take.pcm as Float32Array<ArrayBuffer>, 0);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    g.gain.value = 1.4;
    src.connect(g);
    g.connect(this.ctx.destination);
    // Capture time of the voice sung against perf time p0: contextTimeAt(rs, p0) + latency.
    const cVoice = contextTimeAt(rs, seg.p0) + take.latency;
    const offset = cVoice - take.firstFrame / take.sampleRate;
    if (offset >= 0 && offset < buf.duration) src.start(seg.c0, offset);
    else if (offset < 0) src.start(seg.c0 - offset, 0);
    return src;
  }

  stopReplay(): void {
    if (this.replaySource) {
      try {
        this.replaySource.stop();
      } catch {
        // ignore
      }
      this.replaySource = null;
    }
  }

  private async acquireWakeLock(): Promise<void> {
    try {
      const wl = (
        navigator as Navigator & {
          wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> };
        }
      ).wakeLock;
      if (wl) this.wakeLock = await wl.request("screen");
    } catch {
      // not available
    }
  }
  private releaseWakeLock(): void {
    void this.wakeLock?.release().catch(() => undefined);
    this.wakeLock = null;
  }

  dispose(): void {
    this.stopReplay();
    this.player.dispose();
    this.closeMic();
    this.analysisWorker?.terminate();
    if (this.stopTimer !== null) window.clearTimeout(this.stopTimer);
    if (this.recTimer !== null) window.clearInterval(this.recTimer);
    this.releaseWakeLock();
  }
}
