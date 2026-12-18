/**
 * Practice session logic outside React: playback, mic, live trace (latency compensated),
 * recording and offline analysis (I04–I07).
 */
import type { Note } from "@poppitch/schema";
import {
  CENTRE_WINDOW_S,
  contextTimeAt,
  segmentRate,
  hzToMidi,
  rangeForPart,
  thresholdsFor,
  centreAtEnd,
  RHYTHM,
  type Segment,
  type Strictness,
} from "@poppitch/core";
import {
  getAudioContext,
  heardContextTime,
  outputLatencyEstimate,
  resumeAudio,
} from "../../audio/context";
import {
  bytesForRates,
  ensureRates,
  availableSpeeds,
  ratesToRender,
  tracksAt,
  type LoadedSong,
} from "../../audio/loader";
import { MicCapture, MicError, Recorder } from "../../audio/mic";
import { Player } from "../../audio/player";
import { playTone } from "../../audio/tone";
import {
  emptyProfile,
  isCalibrated,
  latencyMs,
  loadProfile,
  type CalibrationProfile,
} from "../../calibration/profile";
import type { TracePoint } from "../../render/highway";
import type { AnalyzeOut, AnalyzeRequest, PitchOut, SegmentAnalysis } from "../../workers/protocol";
import { getSettings, updateSettings } from "../../app/settings";
import { toast } from "../toast";
import { t } from "../../i18n/i18n";
import SignalsmithStretch, { type StretchNode } from "signalsmith-stretch";

/** Input peak treated as clipping, and how long the warning stays up after the last one. */
const CLIP_PEAK = 0.98;
const CLIP_HOLD_MS = 3000;
export type Mode = "idle" | "listen" | "check";

export interface Snapshot {
  mode: Mode;
  playing: boolean;
  micOn: boolean;
  micError: MicError["kind"] | null;
  /** The chosen mic is not detected: the default one is used (offer to forget it). */
  micMissing: boolean;
  micLabel: string;
  micForcedOn: string[];
  micBluetooth: boolean;
  level: number;
  /** The input hit full scale in the last seconds: the singer should lower the gain. */
  clipping: boolean;
  analyzing: number | null;
  results: SegmentAnalysis[] | null;
  resultsError: string | null;
  calibrated: boolean;
  latencyMs: number;
  latencySource: "measured" | "estimated";
  ownGuideWarning: boolean;
  recordingSeconds: number;
  /** Download of slowed tracks in progress. */
  loadingRates: { loaded: number; total: number } | null;
  /** Slowed tracks being rendered here from the MIDI: progress 0–1, null when not. */
  rendering: number | null;
  /** Speed of the pass being played (1 when stopped). */
  rate: number;
  version: number;
}

/**
 * Speeds of successive loop passes, among the `available` ones: the chosen speed, then halfway
 * to 100 % (when that is a real step, 10 % or more from both), then 100 % (progressive loop).
 * Without progression: the chosen speed throughout. At most three speeds, so at most two
 * slowed track sets are held in memory.
 */
export function passRates(
  available: readonly number[],
  start: number,
  progressive: boolean,
): number[] {
  const near = (r: number) =>
    available.reduce((b, x) => (Math.abs(x - r) < Math.abs(b - r) ? x : b), 1);
  const s = near(start);
  if (!progressive || s >= 1) return [s];
  const mid = near((s + 1) / 2);
  return mid - s >= 0.1 - 1e-9 && 1 - mid >= 0.1 - 1e-9 ? [s, mid, 1] : [s, 1];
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
  /** Rhythm parts: time of the last hit heard live. */
  private lastHit = -Infinity;
  private listeners = new Set<() => void>();
  private snap: Snapshot;
  private replaySource: AudioBufferSourceNode | null = null;
  /** Voice slowed down with Signalsmith Stretch when replaying slower than it was sung. */
  private replayStretch: AudioNode | null = null;
  /** Each replay bumps it, so a replay superseded while its stretcher loads stays silent. */
  private replayToken = 0;
  private hopGuess = 1 / 240;

  constructor(song: LoadedSong) {
    this.song = song;
    this.notes = song.timeline.notes;
    this.ctx = getAudioContext();
    this.player = new Player(
      this.ctx,
      (rate) => tracksAt(song, rate),
      song.manifest.beats,
      song.manifest.durationSeconds,
    );
    this.snap = {
      mode: "idle",
      playing: false,
      micOn: false,
      micError: null,
      micMissing: false,
      micLabel: "",
      micForcedOn: [],
      micBluetooth: false,
      level: 0,
      clipping: false,
      analyzing: null,
      results: null,
      resultsError: null,
      calibrated: false,
      latencyMs: 0,
      latencySource: "estimated",
      ownGuideWarning: false,
      recordingSeconds: 0,
      loadingRates: null,
      rendering: null,
      rate: 1,
      version: 0,
    };
    this.player.onSegment = (seg) => {
      // Fresh trace for each play/loop iteration.
      this.live = [];
      this.lit.clear();
      this.litFrames.clear();
      this.set({ rate: segmentRate(seg) });
    };
    this.player.onStop = (p, reason) => {
      this.releaseWakeLock();
      this.stopReplay();
      if (this.snap.mode === "check") {
        // Stopped by the singer: only what was played is judged (not the rest as "missed").
        if (reason === "user")
          this.recRange = {
            from: this.recRange.from,
            to: Math.max(this.recRange.from, Math.min(this.recRange.to, p)),
          };
        this.finishRecording();
      }
      this.set({ playing: false, mode: "idle", rate: 1 });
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
    const p = await loadProfile(this.mic.info.deviceId, this.ctx.sampleRate, this.mic.info.label);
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
      const s = getSettings();
      this.mic = await MicCapture.open(this.ctx, s.inputDeviceId, s.inputDeviceLabel);
      if (this.mic.info.recovered) {
        updateSettings({
          inputDeviceId: this.mic.info.deviceId,
          inputDeviceLabel: this.mic.info.label,
        });
        toast(t("mic.recovered", { label: this.mic.info.label }));
      }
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
    let clipUntil = 0;
    this.levelTimer = window.setInterval(() => {
      const pk = this.mic?.takePeak() ?? 0;
      const now = performance.now();
      if (pk >= CLIP_PEAK) clipUntil = now + CLIP_HOLD_MS;
      const clipping = now < clipUntil;
      if (clipping !== this.snap.clipping || pk !== this.snap.level)
        this.set({ level: pk, clipping });
    }, 120);
    navigator.mediaDevices?.addEventListener?.("devicechange", this.onDeviceChange);
    this.set({
      micOn: true,
      micError: null,
      micMissing: this.mic.info.missing,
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
    this.set({ micOn: false, level: 0, clipping: false });
  }

  private onLiveFrames(m: PitchOut): void {
    const lat = this.latencySeconds;
    const st = getSettings();
    const tol = thresholdsFor(st.strictness, st.pitchToleranceCents).sustainAcceptableCents;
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
      if (this.player.playing && this.isRhythm) this.liveHit(t, f.db);
      if (this.player.playing && voiced && f.conf >= 0.5 && !this.isRhythm) {
        const n = this.noteAt(t);
        // Judge the perceived pitch (vibrato averaged out), as the report does.
        const centre = centreAtEnd(this.live, CENTRE_WINDOW_S * this.player.rate);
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

  private get isRhythm(): boolean {
    return !!this.song.manifest.parts.find((p) => p.id === this.song.partId)?.rhythm;
  }

  /** Rhythm parts: a sharp rise of the level lights the note it falls on. */
  private liveHit(t: number, db: number): void {
    const floor = this.profile?.input?.noiseFloorDb ?? -60;
    if (db < floor + RHYTHM.aboveFloorDb || t - this.lastHit < RHYTHM.refractoryS) return;
    let min = Infinity;
    for (let i = this.live.length - 2; i >= 0 && this.live[i]!.t >= t - RHYTHM.riseWindowS; i--)
      min = Math.min(min, this.live[i]!.db);
    if (!(db - min >= RHYTHM.riseDb)) return;
    this.lastHit = t;
    const st = getSettings();
    const win = thresholdsFor(st.strictness, st.pitchToleranceCents).onsetClearMs / 1000;
    let best: Note | null = null;
    for (const n of this.notes) {
      if (n.startSeconds > t + win) break;
      if (Math.abs(n.startSeconds - t) <= win && !this.lit.has(n.id))
        if (!best || Math.abs(n.startSeconds - t) < Math.abs(best.startSeconds - t)) best = n;
    }
    if (best) this.lit.set(best.id, 1);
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

  // ---- speed ----
  /** Speeds offered for this part (see availableSpeeds). */
  get speeds(): number[] {
    return availableSpeeds(this.song);
  }

  /** Speeds of successive passes for the current settings (see passRates). */
  plannedRates(loop: boolean): number[] {
    const s = getSettings();
    return passRates(this.speeds, s.playbackRate, loop && s.progressiveLoop);
  }

  /** Downloads the slowed tracks needed (progress in the snapshot). False on failure. */
  async prepareRates(rates: readonly number[]): Promise<boolean> {
    const total = bytesForRates(this.song, rates);
    const rendering = ratesToRender(this.song, rates).length ? 0 : null;
    let loaded = 0;
    this.set({ loadingRates: total ? { loaded, total } : null, rendering });
    try {
      await ensureRates(
        this.song,
        rates,
        (n) => {
          loaded += n;
          if (total) this.set({ loadingRates: { loaded, total } });
        },
        (done) => this.set({ rendering: done }),
      );
      return true;
    } catch (e) {
      this.set({ resultsError: e instanceof Error ? e.message : String(e) });
      return false;
    } finally {
      this.set({ loadingRates: null, rendering: null });
    }
  }

  // ---- transport ----
  async play(
    mode: "listen" | "check",
    range: { from: number; to: number },
    loop: boolean,
    /** Moving in the song while listening: restart right there, no first note or count-in. */
    opts: { quick?: boolean } = {},
  ): Promise<void> {
    await resumeAudio();
    const rates = this.plannedRates(loop);
    if (!(await this.prepareRates(rates))) return;
    if (mode === "check") {
      if (!(await this.openMic())) return;
      this.set({ results: null, resultsError: null });
    }
    this.stopReplay();
    this.set({ mode, ownGuideWarning: false });
    this.applyVolumes();
    const s = getSettings();
    // Resuming in the middle of the range: from the start of that measure (heard in context,
    // with the count-in over the bar before), not from the exact point where it stopped.
    const pos = this.player.position;
    const from =
      pos > range.from && pos < range.to - 0.5 && mode === "listen"
        ? Math.max(range.from, this.measureStartAt(pos))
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
        this.set({ rate: segmentRate(seg) });
      };
    } else {
      this.player.onSegment = (seg) => {
        this.live = [];
        this.lit.clear();
        this.litFrames.clear();
        this.set({ rate: segmentRate(seg) });
      };
    }
    const start = mode === "check" ? range.from : from;
    this.player.play({
      from: start,
      countInBars: opts.quick ? 0 : s.countInBars,
      preroll: !opts.quick,
      cue:
        s.firstNoteCue && !opts.quick
          ? { pitches: this.firstPitchesFrom(start), a4Hz: this.a4, hold: 1.4 }
          : null,
      loop: loop ? { a: range.from, b: range.to } : null,
      until: range.to,
      rate: rates[0],
      rateForPass: (k) => rates[Math.min(k, rates.length - 1)]!,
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

  private get a4(): number {
    return this.song.manifest.tuningA4Hz;
  }

  /** Start of the measure occurrence containing `p`. */
  private measureStartAt(p: number): number {
    let start = 0;
    for (const m of this.song.manifest.measures) {
      if (m.startSeconds > p + 1e-3) break;
      start = m.startSeconds;
    }
    return start;
  }

  /** Pitches of the first note to sing at or after `p` (the one already sounding counts). */
  firstPitchesFrom(p: number): number[] {
    const n = this.notes.find((x) => x.endSeconds > p + 0.05);
    return n ? [...n.pitches] : [];
  }

  /** Plays a key of the highway's keyboard (not during a check: it would be recorded). */
  async playKey(midi: number): Promise<void> {
    if (this.player.playing && this.snap.mode === "check") return;
    await resumeAudio();
    playTone(this.ctx, this.ctx.destination, [midi], { hold: 0.9, a4Hz: this.a4 });
  }

  /** Stops; playback will resume from what was last heard (not what was already scheduled). */
  stop(): void {
    if (!this.player.playing) return;
    const heard = this.player.perfAt(heardContextTime(this.ctx));
    this.player.stop("user");
    if (this.snap.mode !== "check" && heard > 0) this.player.seek(heard);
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
        getSettings().pitchToleranceCents,
      ),
      tuningA4Hz: this.song.manifest.tuningA4Hz,
      noiseFloorDb: this.profile?.input?.noiseFloorDb ?? null,
      minHz: range.minHz,
      maxHz: range.maxHz,
      rhythm: !!part?.rhythm,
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

  /**
   * Replays a region with the recorded voice and the other parts (I06), at the speed the
   * take was sung (pass `segmentId` to pick a loop pass; default: the last one covering it).
   */
  async replay(
    from: number,
    to: number,
    segmentId?: number,
    withVoice = true,
    /** Replay speed; default: the speed the take was sung at. */
    replayRate?: number,
  ): Promise<void> {
    const take = this.lastTake;
    await resumeAudio();
    this.stopReplay();
    const token = ++this.replayToken;
    const rs = take ? recordedSegment(take.segments, from, segmentId) : null;
    const sung = rs ? segmentRate(rs) : 1;
    const rate = replayRate ?? sung;
    // Keep the speeds of the current settings loaded too.
    const keep = new Set([...this.plannedRates(true), rate]);
    if (!(await this.prepareRates([...keep]))) return;
    // The voice at another speed than sung: stretched live (pitch kept), ready before starting.
    const stretch =
      withVoice && take && rs && Math.abs(rate - sung) > 1e-6
        ? await this.voiceStretchFor(take)
        : null;
    if (token !== this.replayToken) {
      stretch?.disconnect();
      return;
    }
    this.set({ mode: "listen" });
    const s = getSettings();
    this.player.setVolumes(0, s.othersVolume, 0);
    this.player.onSegment = (seg) => {
      this.live = [];
      this.set({ rate: segmentRate(seg) });
    };
    const seg = this.player.play({
      from: Math.max(0, from),
      countInBars: 0,
      loop: null,
      until: to,
      rate,
    });
    this.set({ playing: true });
    if (stretch && take && rs) {
      this.replayStretch = stretch;
      // Voice buffer time of perf p0 (as in voiceSourceFor), then voice time advances at
      // rate / sung per second of replay.
      const cVoice = contextTimeAt(rs, seg.p0) + take.latency;
      const offset = cVoice - take.firstFrame / take.sampleRate;
      const speed = rate / sung;
      const start = offset >= 0 ? seg.c0 : seg.c0 - offset / speed;
      stretch.schedule({ output: start, input: Math.max(0, offset), rate: speed, active: true });
    } else if (withVoice && take && rs) {
      const src = this.voiceSourceFor(take, seg, rs);
      if (src) this.replaySource = src;
    }
  }

  /** A Signalsmith Stretch node loaded with the take's voice, connected at the voice level. */
  private async voiceStretchFor(
    take: NonNullable<PracticeController["lastTake"]>,
  ): Promise<StretchNode> {
    const node = await SignalsmithStretch(this.ctx, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    await node.addBuffers([take.pcm.slice()]);
    const g = this.ctx.createGain();
    g.gain.value = 1.4 * getSettings().replayVoiceVolume;
    node.connect(g);
    g.connect(this.ctx.destination);
    return node;
  }

  private voiceSourceFor(
    take: NonNullable<PracticeController["lastTake"]>,
    seg: Segment,
    rs: Segment,
  ): AudioBufferSourceNode | null {
    const buf = this.ctx.createBuffer(1, take.pcm.length, take.sampleRate);
    buf.copyToChannel(take.pcm as Float32Array<ArrayBuffer>, 0);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    g.gain.value = 1.4 * getSettings().replayVoiceVolume;
    src.connect(g);
    g.connect(this.ctx.destination);
    // Capture time of the voice sung against perf time p0: contextTimeAt(rs, p0) + latency.
    // The replay runs at the same speed as the take, so the voice plays at its own speed.
    const cVoice = contextTimeAt(rs, seg.p0) + take.latency;
    const offset = cVoice - take.firstFrame / take.sampleRate;
    if (offset >= 0 && offset < buf.duration) src.start(seg.c0, offset);
    else if (offset < 0) src.start(seg.c0 - offset, 0);
    return src;
  }

  stopReplay(): void {
    if (this.replayStretch) {
      const n = this.replayStretch as StretchNode;
      try {
        n.stop();
      } catch {
        // ignore
      }
      n.disconnect();
      this.replayStretch = null;
    }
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

/** Recorded segment to replay: by id, else the last one that started at or before `from`. */
export function recordedSegment(
  segments: readonly Segment[],
  from: number,
  segmentId?: number,
): Segment | null {
  if (segmentId !== undefined) {
    const s = segments.find((x) => x.id === segmentId);
    if (s) return s;
  }
  let rs: Segment | null = segments[0] ?? null;
  for (const x of segments) if (x.p0 <= from + 1e-6) rs = x;
  return rs;
}
