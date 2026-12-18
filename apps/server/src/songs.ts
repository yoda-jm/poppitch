/**
 * What the admins set for each song (<auth>/songs.json): its group in the song list and, per
 * part, a label and whether it is sung. A small JSON file, written rarely.
 */
import { readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fail } from "./http.ts";
import { cleanName } from "./singers.ts";

export interface PartSetting {
  label?: string;
  singable?: boolean;
}
export interface SongSetting {
  group?: string;
  parts?: Record<string, PartSetting>;
}

export const SONG_ID = /^[a-z0-9-]{1,120}$/;

/** A song's settings from a request body: unknown keys dropped, texts cleaned; null if empty. */
export function cleanSetting(v: unknown): SongSetting | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) fail(400, "Réglages invalides");
  const b = v as { group?: unknown; parts?: unknown };
  const out: SongSetting = {};
  if (typeof b.group === "string") out.group = cleanName(b.group, 80);
  else if (b.group !== undefined && b.group !== null) fail(400, "Réglages invalides");
  if (b.parts !== undefined && b.parts !== null) {
    if (typeof b.parts !== "object" || Array.isArray(b.parts)) fail(400, "Réglages invalides");
    const parts: Record<string, PartSetting> = {};
    for (const [id, p] of Object.entries(b.parts as Record<string, unknown>)) {
      if (!SONG_ID.test(id) || !p || typeof p !== "object") fail(400, "Réglages invalides");
      const q = p as { label?: unknown; singable?: unknown };
      const o: PartSetting = {};
      if (typeof q.label === "string" && cleanName(q.label, 60)) o.label = cleanName(q.label, 60);
      if (typeof q.singable === "boolean") o.singable = q.singable;
      if (Object.keys(o).length) parts[id] = o;
    }
    if (Object.keys(parts).length) out.parts = parts;
  }
  return Object.keys(out).length ? out : null;
}

export class SongSettings {
  private readonly file: string;
  private cache: { mtime: number; map: Record<string, SongSetting> } = { mtime: -1, map: {} };

  constructor(dir: string) {
    this.file = join(dir, "songs.json");
  }

  all(): Record<string, SongSetting> {
    try {
      const m = statSync(this.file).mtimeMs;
      if (m !== this.cache.mtime) {
        const j = JSON.parse(readFileSync(this.file, "utf8")) as {
          songs?: Record<string, unknown>;
        };
        const map: Record<string, SongSetting> = {};
        for (const [id, s] of Object.entries(j.songs ?? {})) {
          try {
            const c = SONG_ID.test(id) ? cleanSetting(s) : null;
            if (c) map[id] = c;
          } catch {
            // a broken entry is skipped, the others still apply
          }
        }
        this.cache = { mtime: m, map };
      }
    } catch {
      this.cache = { mtime: -1, map: {} };
    }
    return this.cache.map;
  }

  /** Replaces a song's settings (null or empty removes them). */
  set(id: string, s: SongSetting | null): void {
    if (!SONG_ID.test(id)) fail(400, "Chanson inconnue");
    const map = { ...this.all() };
    if (s) map[id] = s;
    else delete map[id];
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ songs: map }, null, 2) + "\n", { mode: 0o600 });
    renameSync(tmp, this.file);
    this.cache = { mtime: -1, map: {} };
  }
}
