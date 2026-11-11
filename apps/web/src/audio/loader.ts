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
  const song: LoadedSong = { manifest, timeline, partId, part: p, minus: mi };
  cache.clear(); // keep memory bounded: one song at a time (I03-K2)
  cache.set(key, song);
  return song;
}
