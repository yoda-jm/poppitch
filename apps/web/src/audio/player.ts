/**
 * Sample-accurate multi-track player driven by the AudioContext clock
 * (specs/03-time-model.md §2, I04-R1..R5).
 */
import type { Beat } from "@poppitch/schema";
import { contextTimeAt, countInTimes, perfTimeAt, segmentRate, type Segment } from "@poppitch/core";
import type { LoadedTrack } from "./loader";
import { playTone } from "./tone";

export interface PlayerTracks {
  part: LoadedTrack;
  minus: LoadedTrack;
}

export interface PlayOptions {
  from: number;
  countInBars: number;
  loop: { a: number; b: number } | null;
  /** Stop automatically at this performance time (end of range). */
  until: number | null;
  /** Playback speed of the first pass (1 = as written). Default 1. */
  rate?: number;
  /** Speed of loop iteration k (0 = first pass); defaults to `rate` for every pass. */
  rateForPass?: (k: number) => number;
  /**
   * Play the music under the count-in (the bars before `from`), not only the clicks, so the
   * entry is heard in context. Not before the start of the song.
   */
  preroll?: boolean;
  /** First note to give before the count-in: played, held, then the count-in starts. */
  cue?: { pitches: readonly number[]; a4Hz: number; hold: number } | null;
}

/** Silence between the end of the cue note and the first count-in click. */
const CUE_GAP = 0.35;

type State = "stopped" | "playing";

const LOOKAHEAD = 0.25;
const TICK_MS = 40;
const START_DELAY = 0.12;
/** Fade-in when playback starts in the middle of the song. */
const FADE_IN = 0.03;

export class Player {
  readonly ctx: AudioContext;
  private readonly tracksByRate: (rate: number) => PlayerTracks | null;
  private readonly beats: readonly Beat[];
  private readonly duration: number;
  readonly partGain: GainNode;
  readonly minusGain: GainNode;
  readonly clickGain: GainNode;
  private sources: AudioBufferSourceNode[] = [];
  private clicks: AudioScheduledSourceNode[] = [];
  private timer: number | null = null;
  private state: State = "stopped";
  private segments: Segment[] = [];
  private nextSegmentId = 1;
  private opts: PlayOptions | null = null;
  private nextBeatIndex = 0;
  private metronomeOn = false;
  private pausedAt = 0;
  private clickBuffers: { hi: AudioBuffer; lo: AudioBuffer };
  /** Called when a new segment starts (play, seek, loop iteration). */
  onSegment: ((s: Segment, kind: "start" | "loop") => void) | null = null;
  /** Called when playback stops by itself (end of range/song) or via stop(). */
  onStop: ((p: number, reason: "end" | "user") => void) | null = null;

  private pass = 0;
  private cueUntil = 0;
  private cuePitches: readonly number[] = [];
  private cue: { stop: () => void } | null = null;

  /** The first note being given before the take (empty once it has ended). */
  get cueKeys(): readonly number[] {
    return this.cue && this.ctx.currentTime < this.cueUntil ? this.cuePitches : [];
  }

  /** `tracks` gives the part/minus tracks rendered at a speed (null if not loaded). */
  constructor(
    ctx: AudioContext,
    tracks: (rate: number) => PlayerTracks | null,
    beats: readonly Beat[],
    duration: number,
  ) {
    this.ctx = ctx;
    this.tracksByRate = tracks;
    this.beats = beats;
    this.duration = duration;
    this.partGain = ctx.createGain();
    this.minusGain = ctx.createGain();
    this.clickGain = ctx.createGain();
    this.partGain.connect(ctx.destination);
    this.minusGain.connect(ctx.destination);
    this.clickGain.connect(ctx.destination);
    this.clickBuffers = { hi: makeClick(ctx, 1760), lo: makeClick(ctx, 1175) };
  }

  get playing(): boolean {
    return this.state === "playing";
  }

  get allSegments(): readonly Segment[] {
    return this.segments;
  }

  /** Speed of the segment being played (1 when stopped). */
  get rate(): number {
    const seg = this.segments[this.segments.length - 1];
    return this.state === "playing" && seg ? segmentRate(seg) : 1;
  }

  setVolumes(part: number, minus: number, click: number): void {
    const now = this.ctx.currentTime;
    this.partGain.gain.setTargetAtTime(part, now, 0.02);
    this.minusGain.gain.setTargetAtTime(minus, now, 0.02);
    this.clickGain.gain.setTargetAtTime(click, now, 0.02);
  }

  setMetronome(on: boolean): void {
    this.metronomeOn = on;
  }

  /**
   * Segment active at context time c: the last one started at or before c, or the first
   * one when c is still in its count-in (segments are in ascending c0 order).
   */
  segmentAt(c: number): Segment | null {
    let seg: Segment | null = this.segments[0] ?? null;
    for (const x of this.segments) if (x.c0 <= c + 1e-9) seg = x;
    return seg;
  }

  /** Performance time for a context time (negative during the count-in). */
  perfAt(c: number): number {
    if (this.state !== "playing") return this.pausedAt;
    const seg = this.segmentAt(c);
    return seg ? perfTimeAt(seg, c) : this.pausedAt;
  }

  get position(): number {
    return this.state === "playing" ? this.perfAt(this.ctx.currentTime) : this.pausedAt;
  }

  play(opts: PlayOptions): Segment {
    this.stopSources();
    this.opts = opts;
    this.segments = [];
    this.state = "playing";
    this.pass = 0;
    const rate = this.rateFor(0);
    // Count-in on the song's beat grid, at the playback speed: from the middle of a bar or a
    // beat, the clicks fall where the beats are and the music enters in step with them.
    const clicks =
      opts.countInBars > 0
        ? countInTimes(this.beats, opts.from, opts.countInBars, this.beatsPerBarAt(opts.from))
        : [];
    const lead = clicks.length ? (opts.from - clicks[0]!.p) / rate : 0;
    let start = this.ctx.currentTime + START_DELAY;
    if (opts.cue?.pitches.length) {
      const cue = playTone(this.ctx, this.ctx.destination, opts.cue.pitches, {
        when: start,
        hold: opts.cue.hold,
        a4Hz: opts.cue.a4Hz,
      });
      this.cue = cue;
      this.cueUntil = cue.end;
      this.cuePitches = opts.cue.pitches;
      start = cue.end + CUE_GAP;
    }
    const c0 = start + lead;
    for (const k of clicks) this.scheduleClick(c0 + (k.p - opts.from) / rate, k.accent, true);
    const audioFrom =
      opts.preroll && clicks.length ? Math.max(0, Math.min(opts.from, clicks[0]!.p)) : opts.from;
    const seg = this.startSegment(opts.from, c0, "start", rate, audioFrom);
    this.nextBeatIndex = this.beats.findIndex((b) => b.seconds >= opts.from - 1e-6);
    if (this.nextBeatIndex < 0) this.nextBeatIndex = this.beats.length;
    this.timer = window.setInterval(() => this.tick(), TICK_MS);
    this.tick();
    return seg;
  }

  stop(reason: "end" | "user" = "user"): void {
    if (this.state !== "playing") return;
    const p = this.position;
    this.pausedAt = Math.max(0, Math.min(this.duration, p));
    this.state = "stopped";
    this.stopSources();
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    this.onStop?.(this.pausedAt, reason);
  }

  seek(p: number): void {
    this.pausedAt = Math.max(0, Math.min(this.duration, p));
  }

  dispose(): void {
    this.stop();
    this.partGain.disconnect();
    this.minusGain.disconnect();
    this.clickGain.disconnect();
  }

  /** Speed for pass k, falling back to 1 when that speed's tracks are not loaded. */
  private rateFor(k: number): number {
    const o = this.opts;
    const r = o?.rateForPass ? o.rateForPass(k) : (o?.rate ?? 1);
    return this.tracksByRate(r) ? r : 1;
  }

  /** `audioFrom` (≤ p0): where the tracks start sounding, before c0 for a pre-roll. */
  private startSegment(
    p0: number,
    c0: number,
    kind: "start" | "loop",
    rate: number,
    audioFrom = p0,
  ): Segment {
    const seg: Segment = { id: this.nextSegmentId++, p0, c0, rate };
    this.segments.push(seg);
    const tracks = this.tracksByRate(rate)!;
    const cStart = c0 - (p0 - audioFrom) / rate;
    for (const [track, gain] of [
      [tracks.part, this.partGain],
      [tracks.minus, this.minusGain],
    ] as const) {
      const src = this.ctx.createBufferSource();
      src.buffer = track.buffer;
      if (kind === "start" && audioFrom > 0.05) {
        // Started in the middle of the song, maybe in the middle of a note: a short fade-in
        // instead of a click. Loop passes join seamlessly and need none.
        const fade = this.ctx.createGain();
        fade.gain.setValueAtTime(0, cStart);
        fade.gain.linearRampToValueAtTime(1, cStart + FADE_IN);
        src.connect(fade);
        fade.connect(gain);
        src.onended = () => fade.disconnect();
      } else src.connect(gain);
      // Slowed renders: audio time = performance time / rate.
      const offset = audioFrom / rate + track.offset;
      if (offset >= 0) src.start(cStart, offset);
      else src.start(cStart - offset, 0);
      this.sources.push(src);
    }
    this.onSegment?.(seg, kind);
    return seg;
  }

  private tick(): void {
    if (this.state !== "playing" || !this.opts) return;
    const now = this.ctx.currentTime;
    const seg = this.segments[this.segments.length - 1]!;
    const end = this.opts.loop ? this.opts.loop.b : (this.opts.until ?? this.duration);
    const cEnd = contextTimeAt(seg, end);
    // Metronome
    if (this.metronomeOn) {
      while (this.nextBeatIndex < this.beats.length) {
        const b = this.beats[this.nextBeatIndex]!;
        if (b.seconds >= end - 1e-6) break;
        const c = contextTimeAt(seg, b.seconds);
        if (c > now + LOOKAHEAD) break;
        if (c >= now - 0.01) this.scheduleClick(c, b.downbeat, false);
        this.nextBeatIndex++;
      }
    } else {
      while (
        this.nextBeatIndex < this.beats.length &&
        contextTimeAt(seg, this.beats[this.nextBeatIndex]!.seconds) <= now + LOOKAHEAD
      ) {
        this.nextBeatIndex++;
      }
    }
    if (cEnd <= now + LOOKAHEAD) {
      if (this.opts.loop) {
        // Seamless loop: stop current sources exactly at cEnd and start the next iteration there.
        for (const s of this.sources) s.stop(cEnd);
        this.sources = [];
        this.pass++;
        this.startSegment(this.opts.loop.a, cEnd, "loop", this.rateFor(this.pass));
        this.nextBeatIndex = this.beats.findIndex((b) => b.seconds >= this.opts!.loop!.a - 1e-6);
        if (this.nextBeatIndex < 0) this.nextBeatIndex = this.beats.length;
      } else if (now >= cEnd) {
        this.pausedAt = end;
        this.stop("end");
        this.pausedAt = end >= this.duration - 0.05 ? 0 : end;
      }
    }
  }

  private scheduleClick(c: number, accent: boolean, countIn: boolean): void {
    const src = this.ctx.createBufferSource();
    src.buffer = accent ? this.clickBuffers.hi : this.clickBuffers.lo;
    const g = this.ctx.createGain();
    g.gain.value = countIn ? 1 : 1;
    src.connect(g);
    g.connect(countIn ? this.ctx.destination : this.clickGain);
    src.start(Math.max(this.ctx.currentTime, c));
    this.clicks.push(src);
    src.onended = () => {
      g.disconnect();
      this.clicks = this.clicks.filter((x) => x !== src);
    };
  }

  private stopSources(): void {
    this.cue?.stop();
    this.cue = null;
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        // not started
      }
      s.disconnect();
    }
    for (const s of this.clicks) {
      try {
        s.stop();
      } catch {
        // ignore
      }
    }
    this.sources = [];
    this.clicks = [];
  }

  beatsPerBarAt(p: number): number {
    const i = Math.max(
      0,
      this.beats.findIndex((b) => b.seconds >= p - 1e-6),
    );
    const occ = this.beats[i]?.occ;
    const n = this.beats.filter((b) => b.occ === occ).length;
    let max = 0;
    for (const b of this.beats) if (b.occ === occ) max = Math.max(max, b.beat);
    return Math.max(n, max, 1);
  }
}

function makeClick(ctx: BaseAudioContext, freq: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.round(0.04 * sr);
  const b = ctx.createBuffer(1, n, sr);
  const d = b.getChannelData(0);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    d[i] = 0.5 * Math.sin(2 * Math.PI * freq * t) * Math.exp(-t * 120);
  }
  return b;
}
