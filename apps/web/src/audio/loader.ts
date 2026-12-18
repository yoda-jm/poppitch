import { authFetch, session } from "../app/session";
import {
  applyPartSettings,
  IndexSchema,
  ManifestSchema,
  TimelineSchema,
  parseOrThrow,
  type AudioFile,
  type Index,
  type Manifest,
  type PartTimeline,
  type SongSettingsMap,
} from "@poppitch/schema";
import { firstOnsetSeconds } from "@poppitch/core";
import { ARRANGEMENTS_BASE } from "../app/config";
import { canRenderMidi, renderPartAt } from "./synth";
import { getAudioContext } from "./context";

let settings: Promise<SongSettingsMap> | null = null;

/** The admins' song settings (groups, part labels, hidden parts); `fresh` to read them again. */
export function songSettings(fresh = false): Promise<SongSettingsMap> {
  if (!settings || fresh) settings = session.songSettings().catch(() => ({}));
  return settings;
}

/** The catalogue, with the admins' part labels and hidden parts applied. */
export async function fetchIndex(): Promise<Index> {
  const r = await authFetch(`${ARRANGEMENTS_BASE}/index.json`, { cache: "no-cache" });
  if (!r.ok) throw new Error(`index.json: HTTP ${r.status}`);
  const index = parseOrThrow(IndexSchema, await r.json(), "index.json");
  const s = await songSettings();
  return {
    ...index,
    songs: index.songs.map((x) => ({
      ...x,
      parts: x.parts.map((p) => applyPartSettings(p, s[x.id])),
    })),
  };
}

/** A song's manifest; `raw` leaves out the admins' settings (the admin screen edits them). */
export async function fetchManifest(songId: string, hash?: string, raw = false): Promise<Manifest> {
  const r = await authFetch(
    `${ARRANGEMENTS_BASE}/${songId}/manifest.json${hash ? `?v=${encodeURIComponent(hash)}` : ""}`,
    {
      cache: hash ? "default" : "no-cache",
    },
  );
  if (!r.ok) throw new Error(`manifest: HTTP ${r.status}`);
  const m = parseOrThrow(ManifestSchema, await r.json(), "manifest.json");
  const s = raw ? undefined : (await songSettings())[songId];
  return s ? { ...m, parts: m.parts.map((p) => applyPartSettings(p, s)) } : m;
}

export async function fetchPartTimeline(m: Manifest, partId: string): Promise<PartTimeline> {
  const r = await authFetch(
    `${ARRANGEMENTS_BASE}/${m.id}/timeline.json?v=${encodeURIComponent(m.contentHash)}`,
  );
  if (!r.ok) throw new Error(`timeline: HTTP ${r.status}`);
  const tl = parseOrThrow(TimelineSchema, await r.json(), "timeline.json");
  const p = tl.parts[partId];
  if (!p) throw new Error(`timeline: no part ${partId}`);
  return p;
}

async function fetchWithProgress(url: string, onBytes: (n: number) => void): Promise<ArrayBuffer> {
  const r = await authFetch(url);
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
 * Speeds offered for this part, fastest first: every step from 100 to 50 % when the package
 * has the MIDI to render them here, otherwise only the published renders.
 */
export function availableSpeeds(song: LoadedSong): number[] {
  if (!canRenderMidi(song.manifest, song.partId)) return renderedRates(song);
  const out: number[] = [];
  for (let r = SPEED_MAX; r >= SPEED_MIN - 1e-9; r -= SPEED_STEP) out.push(snapSpeed(r));
  return out;
}

/** Closest offered speed (for a setting chosen on another song). */
export function nearestSpeed(song: LoadedSong, r: number): number {
  return availableSpeeds(song).reduce((best, x) =>
    Math.abs(x - r) < Math.abs(best - r) ? x : best,
  );
}

function slowFile(song: LoadedSong, rate: number) {
  const part = song.manifest.parts.find((p) => p.id === song.partId);
  return part?.audio?.slow?.find((x) => Math.abs(x.rate - rate) < 1e-6) ?? null;
}

/** Bytes still to download to play at these rates (published slowed renders). */
export function bytesForRates(song: LoadedSong, rates: readonly number[]): number {
  let n = 0;
  for (const r of rates) {
    if (r === 1 || song.slow.has(r)) continue;
    const s = slowFile(song, r);
    if (s) n += s.part.bytes + s.minus.bytes;
  }
  return n;
}

/** Rates among these that must be rendered here from the MIDI (no published file). */
export function ratesToRender(song: LoadedSong, rates: readonly number[]): number[] {
  return rates.filter((r) => r !== 1 && !song.slow.has(r) && !slowFile(song, r));
}

/**
 * Makes the tracks for these rates ready (1 is always loaded): downloads the published slowed
 * renders, and renders the other speeds here from the MIDI. Keeps only the rates asked for, to
 * bound memory (decoded audio is large on phones).
 */
export async function ensureRates(
  song: LoadedSong,
  rates: readonly number[],
  onBytes: (n: number) => void,
  onRender?: (done: number) => void,
): Promise<void> {
  for (const r of [...song.slow.keys()]) if (!rates.includes(r)) song.slow.delete(r);
  const todo = ratesToRender(song, rates);
  for (const r of rates) {
    if (r === 1 || song.slow.has(r)) continue;
    const s = slowFile(song, r);
    if (s) {
      const [p, m] = await Promise.all([
        loadTrack(song.manifest, s.part, onBytes),
        loadTrack(song.manifest, s.minus, onBytes),
      ]);
      song.slow.set(r, { part: p, minus: m });
      continue;
    }
    if (!canRenderMidi(song.manifest, song.partId))
      throw new Error(`No ${Math.round(r * 100)}% version for this part`);
    const k = todo.indexOf(r);
    const out = await renderPartAt(song.manifest, song.partId, r, (d) =>
      onRender?.((k + d) / todo.length),
    );
    const ctx = getAudioContext();
    const track = (x: Float32Array): LoadedTrack => {
      const b = ctx.createBuffer(1, x.length, out.sampleRate);
      b.getChannelData(0).set(x);
      // Rendered from the MIDI with the importer's trim: aligned by construction.
      return { buffer: b, offset: 0, measuredOffsetMs: null };
    };
    song.slow.set(r, { part: track(out.part), minus: track(out.minus) });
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
