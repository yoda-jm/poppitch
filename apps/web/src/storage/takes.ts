/** Local takes (I08). */
import { authFetch, currentSinger } from "../app/session";
import { COMMA_CENTS } from "@poppitch/core";
import { strToU8, strFromU8, unzipSync, zipSync } from "fflate";
import type { SegmentAnalysis, Trace } from "../workers/protocol";
import { db, requestPersistence, STORE_TAKES } from "./db";

export const TAKE_SCHEMA = 1;

export interface TakeRecord {
  schema: number;
  id: string;
  createdAt: number;
  songId: string;
  songTitle: string;
  contentHash: string;
  partId: string;
  partLabel: string;
  range: { from: number; to: number; label: string };
  strictness: string;
  /** Pitch tolerance used (commas); absent on takes recorded before the setting existed. */
  /** Tolerance in cents ("acceptable" limit) used for this take. */
  pitchToleranceCents?: number;
  /** Older takes: tolerance in commas (in-tune band). */
  pitchToleranceCommas?: number;
  calibrated: boolean;
  latencyMs: number;
  profileId: string | null;
  segments: SegmentAnalysis[];
  /** Optional audio, 16-bit PCM at half rate, with the data needed to align it. */
  audio: {
    pcm16: Int16Array;
    sampleRate: number;
    firstFrame: number;
    contextRate: number;
    segments: { id: number; p0: number; c0: number }[];
  } | null;
}

/** Tolerance of a take in cents, whatever version saved it (old takes: commas). */
export function takeToleranceCents(take: {
  pitchToleranceCents?: number;
  pitchToleranceCommas?: number;
}): number | undefined {
  if (take.pitchToleranceCents !== undefined) return take.pitchToleranceCents;
  return take.pitchToleranceCommas !== undefined
    ? take.pitchToleranceCommas * COMMA_CENTS
    : undefined;
}

export function newTakeId(): string {
  return `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export async function saveTake(take: TakeRecord): Promise<void> {
  await db.put(STORE_TAKES, take);
  void requestPersistence();
}

export async function listTakes(): Promise<TakeRecord[]> {
  try {
    const all = await db.all<TakeRecord>(STORE_TAKES);
    return all.sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export async function getTake(id: string): Promise<TakeRecord | null> {
  return (await db.get<TakeRecord>(STORE_TAKES, id)) ?? null;
}

export async function deleteTake(id: string): Promise<void> {
  await db.delete(STORE_TAKES, id);
}

export async function deleteTakesOfSong(songId: string): Promise<void> {
  for (const t of await listTakes()) if (t.songId === songId) await db.delete(STORE_TAKES, t.id);
}

/** Downsamples by an integer factor with box averaging and converts to 16-bit. */
export function compactAudio(
  pcm: Float32Array,
  sampleRate: number,
): { pcm16: Int16Array; sampleRate: number } {
  const factor = sampleRate >= 40000 ? 2 : 1;
  const n = Math.floor(pcm.length / factor);
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k < factor; k++) s += pcm[i * factor + k]!;
    const v = Math.max(-1, Math.min(1, s / factor));
    out[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  return { pcm16: out, sampleRate: sampleRate / factor };
}

export function expandAudio(pcm16: Int16Array): Float32Array {
  const out = new Float32Array(pcm16.length);
  for (let i = 0; i < pcm16.length; i++) out[i] = pcm16[i]! / 32768;
  return out;
}

// ---- Export / import (ZIP of JSON + raw audio) ----

function traceToJson(t: Trace) {
  return {
    t: [...t.t],
    midi: [...t.midi].map((v) => (Number.isNaN(v) ? null : v)),
    conf: [...t.conf],
    db: [...t.db],
  };
}
function traceFromJson(j: {
  t: number[];
  midi: (number | null)[];
  conf: number[];
  db: number[];
}): Trace {
  return {
    t: Float32Array.from(j.t),
    midi: Float32Array.from(j.midi.map((v) => (v === null ? NaN : v))),
    conf: Float32Array.from(j.conf),
    db: Float32Array.from(j.db),
  };
}

export function exportTakes(takes: TakeRecord[], extra: Record<string, unknown> = {}): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  for (const [name, value] of Object.entries(extra))
    files[name] = strToU8(JSON.stringify(value, null, 1));
  for (const t of takes) {
    const { audio, segments, ...meta } = t;
    const json = {
      ...meta,
      segments: segments.map((s) => ({ ...s, trace: traceToJson(s.trace) })),
      audio: audio
        ? {
            sampleRate: audio.sampleRate,
            firstFrame: audio.firstFrame,
            contextRate: audio.contextRate,
            segments: audio.segments,
          }
        : null,
    };
    files[`${t.id}/take.json`] = strToU8(JSON.stringify(json));
    if (audio) files[`${t.id}/audio.pcm16`] = new Uint8Array(audio.pcm16.buffer.slice(0));
  }
  files["README.txt"] = strToU8(
    "PopPitch takes export. One folder per take: take.json (+ audio.pcm16, little-endian 16-bit mono).\n",
  );
  return zipSync(files);
}

export async function importTakes(zip: Uint8Array): Promise<number> {
  const files = unzipSync(zip);
  let n = 0;
  for (const [name, data] of Object.entries(files)) {
    if (!name.endsWith("/take.json")) continue;
    const j = JSON.parse(strFromU8(data)) as Omit<TakeRecord, "segments" | "audio"> & {
      segments: (Omit<SegmentAnalysis, "trace"> & { trace: Parameters<typeof traceFromJson>[0] })[];
      audio: Omit<NonNullable<TakeRecord["audio"]>, "pcm16"> | null;
    };
    if (j.schema !== TAKE_SCHEMA) continue;
    const pcm = files[name.replace("take.json", "audio.pcm16")];
    const take: TakeRecord = {
      ...j,
      segments: j.segments.map((s) => ({ ...s, trace: traceFromJson(s.trace) })),
      audio:
        j.audio && pcm
          ? {
              ...j.audio,
              pcm16: new Int16Array(
                pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength),
              ),
            }
          : null,
    };
    await saveTake(take);
    n++;
  }
  return n;
}

/**
 * Sends takes to the organiser (write-only drop box on the choir's server, under the singer's
 * name).
 * Only on an explicit click; the zip holds the takes, an optional comment and device details.
 */
export async function sendTakes(takes: TakeRecord[], comment: string): Promise<string> {
  const zip = exportTakes(takes, {
    "sent.json": {
      sentAt: new Date().toISOString(),
      singer: currentSinger()?.name ?? null,
      comment,
      userAgent: navigator.userAgent,
      screen: { w: screen.width, h: screen.height, dpr: devicePixelRatio },
      takes: takes.map((x) => ({ id: x.id, song: x.songId, part: x.partId, audio: !!x.audio })),
    },
  });
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  const name = `${new Date().toISOString().replace(/[:.]/g, "-")}-${rand}.zip`;
  const r = await authFetch(`/uploads/${name}`, {
    method: "PUT",
    body: zip as BlobPart,
    headers: { "Content-Type": "application/zip" },
    credentials: "same-origin",
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return name;
}

export function download(data: Uint8Array, name: string, type: string): void {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
