/**
 * The list of names singers pick from (<auth>/singers.json), managed by the admins. A small
 * JSON file: a choir is a few dozen names, written rarely.
 */
import { randomBytes } from "node:crypto";
import { readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fail } from "./http.ts";

export interface Singer {
  id: string;
  name: string;
  /** #rrggbb */
  color: string;
  /** Picking this name asks for the admin password (optional); the session can manage names. */
  admin: boolean;
}

export const COLOR = /^#[0-9a-f]{6}$/i;
const PALETTE = [
  "#ff3d9a",
  "#ffd21e",
  "#58c93a",
  "#3aa6ff",
  "#a35cff",
  "#ff8a1e",
  "#1ec9b8",
  "#ec2f2f",
  "#8f6b4a",
  "#6b7a8f",
];

/** A display name: trimmed, single spaces, no control characters, at most `max` characters. */
export function cleanName(v: unknown, max = 40): string {
  return String(v ?? "")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

const key = (name: string) => name.toLocaleLowerCase("fr").normalize("NFC");

export class Singers {
  private readonly file: string;
  private cache: { mtime: number; list: Singer[] } = { mtime: -1, list: [] };

  constructor(dir: string) {
    this.file = join(dir, "singers.json");
  }

  all(): Singer[] {
    try {
      const m = statSync(this.file).mtimeMs;
      if (m !== this.cache.mtime) {
        const j = JSON.parse(readFileSync(this.file, "utf8")) as { singers?: Partial<Singer>[] };
        const list = (j.singers ?? [])
          .filter((s) => typeof s.id === "string" && typeof s.name === "string")
          .map((s) => ({
            id: s.id!,
            name: s.name!,
            color: COLOR.test(String(s.color)) ? s.color! : "#6b7a8f",
            admin: !!s.admin,
          }));
        this.cache = { mtime: m, list };
      }
    } catch {
      this.cache = { mtime: -1, list: [] };
    }
    return [...this.cache.list].sort((a, b) => a.name.localeCompare(b.name, "fr"));
  }

  get(id: string): Singer | null {
    return this.all().find((s) => s.id === id) ?? null;
  }

  private save(list: Singer[]): void {
    writeFileSync(this.file + ".tmp", JSON.stringify({ singers: list }, null, 2) + "\n", {
      mode: 0o600,
    });
    renameSync(this.file + ".tmp", this.file);
    this.cache.mtime = -1;
  }

  add(name: string, color?: string, admin = false): Singer {
    const n = cleanName(name);
    if (n.length < 2) fail(400, "Choisis un nom d'au moins 2 lettres");
    const list = this.all();
    const existing = list.find((s) => key(s.name) === key(n));
    if (existing) return existing;
    const used = new Set(list.map((s) => s.color.toLowerCase()));
    const s: Singer = {
      id: `s${randomBytes(6).toString("base64url")}`,
      name: n,
      color:
        color && COLOR.test(color)
          ? color
          : (PALETTE.find((c) => !used.has(c)) ?? PALETTE[list.length % PALETTE.length]!),
      admin,
    };
    this.save([...list, s]);
    return s;
  }

  update(id: string, patch: { name?: unknown; color?: unknown; admin?: unknown }): Singer {
    const list = this.all();
    const s = list.find((x) => x.id === id) ?? fail(404, "Nom inconnu");
    if (patch.name !== undefined) {
      const n = cleanName(patch.name);
      if (n.length < 2) fail(400, "Nom trop court");
      if (list.some((x) => x.id !== id && key(x.name) === key(n))) fail(409, "Ce nom existe déjà");
      s.name = n;
    }
    if (patch.color !== undefined) {
      if (!COLOR.test(String(patch.color))) fail(400, "Couleur invalide (#rrggbb)");
      s.color = String(patch.color);
    }
    if (patch.admin !== undefined) s.admin = !!patch.admin;
    this.save(list);
    return s;
  }

  remove(id: string): void {
    const list = this.all();
    if (!list.some((s) => s.id === id)) fail(404, "Nom inconnu");
    this.save(list.filter((s) => s.id !== id));
  }
}
