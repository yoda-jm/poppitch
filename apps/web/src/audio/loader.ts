import {
  IndexSchema,
  ManifestSchema,
  TimelineSchema,
  parseOrThrow,
  type AudioFile,
  type Index,
  type Manifest,
  type PartTimeline,
} from "@poppitch/schema";
import { firstOnsetSeconds } from "@poppitch/core";
import { ARRANGEMENTS_BASE } from "../app/config";
import type { StretchOut, StretchRequest } from "../workers/protocol";
import { getAudioContext } from "./context";

export async function fetchIndex(): Promise<Index> {
  const r = await fetch(`${ARRANGEMENTS_BASE}/index.json`, { cache: "no-cache" });
  if (!r.ok) throw new Error(`index.json: HTTP ${r.status}`);
  return parseOrThrow(IndexSchema, await r.json(), "index.json");
}

export async function fetchManifest(songId: string, hash?: string): Promise<Manifest> {
  const r = await fetch(
    `${ARRANGEMENTS_BASE}/${songId}/manifest.json${hash ? `?v=${encodeURIComponent(hash)}` : ""}`,
    {
      cache: hash ? "default" : "no-cache",
    },
  );
  if (!r.ok) throw new Error(`manifest: HTTP ${r.status}`);
  return parseOrThrow(ManifestSchema, await r.json(), "manifest.json");
}

export async function fetchPartTimeline(m: Manifest, partId: string): Promise<PartTimeline> {
  const r = await fetch(
    `${ARRANGEMENTS_BASE}/${m.id}/timeline.json?v=${encodeURIComponent(m.contentHash)}`,
  );
  if (!r.ok) throw new Error(`timeline: HTTP ${r.status}`);
  const tl = parseOrThrow(TimelineSchema, await r.json(), "timeline.json");
  const p = tl.parts[partId];
  if (!p) throw new Error(`timeline: no part ${partId}`);
  return p;
}

async function fetchWithProgress(url: string, onBytes: (n: number) => void): Promise<ArrayBuffer> {
  const r = await fetch(url);
  if (!r.ok || !r.body) throw new Error(`${url}: HTTP ${r.status}`);
  const reader = r.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
    onBytes(value.length);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out.buffer;
}

export interface LoadedTrack {
  buffer: AudioBuffer;
  /**
   * Decoder start offset in seconds: the content expected at performance time p is at
   * buffer time p + offset (MP3 encoder delay not trimmed by some decoders).
   */
  offset: number;
  measuredOffsetMs: number | null;
}

export async function loadTrack(
  m: Manifest,
  file: AudioFile,
  onBytes: (n: number) => void,
): Promise<LoadedTrack> {
  const ctx = getAudioContext();
  const data = await fetchWithProgress(
    `${ARRANGEMENTS_BASE}/${m.id}/${file.path}?v=${encodeURIComponent(m.contentHash)}`,
    onBytes,
  );
  let buffer: AudioBuffer;
  try {
    buffer = await ctx.decodeAudioData(data);
  } catch (e) {
    throw new Error(`decode ${file.path}: ${e instanceof Error ? e.message : String(e)}`);
  }
  let offset = 0;
  let measured: number | null = null;
  if (file.firstOnsetSeconds !== null) {
    const got = firstOnsetSeconds(buffer.getChannelData(0), buffer.sampleRate);
    if (got !== null) {
      measured = (got - file.firstOnsetSeconds) * 1000;
      // Only correct plausible codec delays; anything larger is reported, not applied.
      if (Math.abs(measured) <= 100) offset = measured / 1000;
    }
  }
  return { buffer, offset, measuredOffsetMs: measured };
}

export interface LoadedSong {
  manifest: Manifest;
  timeline: PartTimeline;
  partId: string;
  part: LoadedTrack;
  minus: LoadedTrack;
  /** Slowed-down tracks ready to play (downloaded renders or stretched here), by rate. */
  slow: Map<number, { part: LoadedTrack; minus: LoadedTrack }>;
}

/** Free playback speed: 50–100 % by steps of 5 %. */
export const SPEED_MIN = 0.5;
export const SPEED_MAX = 1;
export const SPEED_STEP = 0.05;

/** Nearest allowed speed. */
export function snapSpeed(r: number): number {
  if (!Number.isFinite(r)) return 1;
  const s = Math.round(r / SPEED_STEP) * SPEED_STEP;
  return Math.round(Math.min(SPEED_MAX, Math.max(SPEED_MIN, s)) * 100) / 100;
}

/** Speeds rendered by the importer for this part (1 plus its slowed renders), fastest first. */
export function renderedRates(song: LoadedSong): number[] {
  const part = song.manifest.parts.find((p) => p.id === song.partId);
  return [1, ...(part?.audio?.slow ?? []).map((s) => s.rate)].sort((a, b) => b - a);
}

/**
 * Track set a speed is made from: its own render when there is one, otherwise the closest
 * render (fewest stretching artefacts), stretched here.
 */
export function sourceRate(song: LoadedSong, rate: number): number {
  const rendered = renderedRates(song);
  if (rendered.some((r) => Math.abs(r - rate) < 1e-6)) return rate;
  return rendered.reduce((best, r) =>
    Math.abs(Math.log(r / rate)) < Math.abs(Math.log(best / rate)) ? r : best,
  );
}

function slowFile(song: LoadedSong, rate: number) {
  const part = song.manifest.parts.find((p) => p.id === song.partId);
  return part?.audio?.slow?.find((x) => Math.abs(x.rate - rate) < 1e-6) ?? null;
}

/** Bytes still to download to play at these rates. */
export function bytesForRates(song: LoadedSong, rates: readonly number[]): number {
  let n = 0;
  const seen = new Set<number>();
  for (const r of rates) {
    if (r === 1 || song.slow.has(r)) continue;
    const src = sourceRate(song, r);
    if (src === 1 || song.slow.has(src) || seen.has(src)) continue;
    seen.add(src);
    const s = slowFile(song, src);
    if (s) n += s.part.bytes + s.minus.bytes;
  }
  return n;
}

/** Whether playing at these rates needs some stretching first. */
export function needsStretch(song: LoadedSong, rates: readonly number[]): boolean {
  return rates.some((r) => r !== 1 && !song.slow.has(r) && sourceRate(song, r) !== r);
}

const channels = (b: AudioBuffer) =>
  Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i).slice());

/** Slows `src` (played at `srcRate`) down or up to `rate` in a worker, pitch kept. */
async function stretchTracks(
  src: { part: LoadedTrack; minus: LoadedTrack },
  srcRate: number,
  rate: number,
): Promise<{ part: LoadedTrack; minus: LoadedTrack }> {
  const ctx = getAudioContext();
  const factor = srcRate / rate;
  const sampleRate = src.part.buffer.sampleRate;
  const req: StretchRequest = {
    part: channels(src.part.buffer),
    minus: channels(src.minus.buffer),
    sampleRate,
    factor,
  };
  const worker = new Worker(new URL("../workers/stretch.worker.ts", import.meta.url), {
    type: "module",
  });
  try {
    const res = await new Promise<StretchOut>((resolve, reject) => {
      worker.onmessage = (e: MessageEvent<StretchOut>) => resolve(e.data);
      worker.onerror = (e) => reject(new Error(e.message || "stretch worker failed"));
      worker.postMessage(
        req,
        [...req.part, ...req.minus].map((c) => c.buffer),
      );
    });
    if (res.type === "error") throw new Error(res.message);
    // Audio time = performance time / rate: the decoder offset scales with the stretch.
    const track = (chs: Float32Array[], from: LoadedTrack): LoadedTrack => {
      const b = ctx.createBuffer(chs.length, chs[0]!.length, sampleRate);
      chs.forEach((c, i) => b.getChannelData(i).set(c));
      return { buffer: b, offset: from.offset * factor, measuredOffsetMs: from.measuredOffsetMs };
    };
    return { part: track(res.part, src.part), minus: track(res.minus, src.minus) };
  } finally {
    worker.terminate();
  }
}

/**
 * Makes the tracks for these rates ready (1 is always loaded): downloads the slowed renders
 * needed and stretches the speeds that have none. Keeps only the rates asked for, to bound
 * memory (decoded audio is large on phones).
 */
export async function ensureRates(
  song: LoadedSong,
  rates: readonly number[],
  onBytes: (n: number) => void,
): Promise<void> {
  for (const r of [...song.slow.keys()]) if (!rates.includes(r)) song.slow.delete(r);
  // Downloaded renders used only as a source for stretching, dropped afterwards.
  const sources = new Map<number, { part: LoadedTrack; minus: LoadedTrack }>();
  const load = async (rate: number) => {
    if (rate === 1) return { part: song.part, minus: song.minus };
    const have = song.slow.get(rate) ?? sources.get(rate);
    if (have) return have;
    const s = slowFile(song, rate);
    if (!s) throw new Error(`No ${Math.round(rate * 100)}% version for this part`);
    const [p, m] = await Promise.all([
      loadTrack(song.manifest, s.part, onBytes),
      loadTrack(song.manifest, s.minus, onBytes),
    ]);
    sources.set(rate, { part: p, minus: m });
    return { part: p, minus: m };
  };
  for (const r of rates) {
    if (r === 1 || song.slow.has(r)) continue;
    const src = sourceRate(song, r);
    const tracks = await load(src);
    song.slow.set(r, src === r ? tracks : await stretchTracks(tracks, src, r));
  }
}

export function tracksAt(
  song: LoadedSong,
  rate: number,
): { part: LoadedTrack; minus: LoadedTrack } | null {
  return rate === 1 ? { part: song.part, minus: song.minus } : (song.slow.get(rate) ?? null);
}

const cache = new Map<string, LoadedSong>();

export async function loadSong(
  songId: string,
  partId: string,
  onProgress: (loaded: number, total: number) => void,
): Promise<LoadedSong> {
  const key = `${songId}/${partId}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const manifest = await fetchManifest(songId);
  const part = manifest.parts.find((p) => p.id === partId);
  if (!part || !part.audio) throw new Error(`Part ${partId} is not available for practice`);
  const total = part.audio.part.bytes + part.audio.minus.bytes;
  let loaded = 0;
  const tick = (n: number) => {
    loaded += n;
    onProgress(loaded, total);
  };
  const [timeline, p, mi] = await Promise.all([
    fetchPartTimeline(manifest, partId),
    loadTrack(manifest, part.audio.part, tick),
    loadTrack(manifest, part.audio.minus, tick),
  ]);
  const song: LoadedSong = { manifest, timeline, partId, part: p, minus: mi, slow: new Map() };
  cache.clear(); // keep memory bounded: one song at a time (I03-K2)
  cache.set(key, song);
  return song;
}
