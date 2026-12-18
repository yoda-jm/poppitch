#!/usr/bin/env node
/**
 * npm run import -- <file...> | --all | --ref A [--no-audio] [--keep-audio] [--allow-offset]
 *                   [--no-settings]
 * With POPPITCH_URL and POPPITCH_API_TOKEN set, the parts the admins made singable (or not) in
 * the app are read from the server first (--no-settings to skip).
 */
import { existsSync } from "node:fs";
import { open, readdir } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { config, env } from "./env";
import { importScore, rebuildIndex, type ImportResult } from "./import";
import { isMusicXml, pickScores } from "./select";
import type { SongSettingsMap } from "@poppitch/schema";

/** The admins' song settings, from the server the packages go to (if it is configured). */
async function serverSettings(): Promise<SongSettingsMap | undefined> {
  const url = env("POPPITCH_URL", "").replace(/\/+$/, "");
  const token = env("POPPITCH_API_TOKEN", "");
  if (!url || !token) return undefined;
  try {
    const r = await fetch(`${url}/api/packages`, { headers: { authorization: `Bearer ${token}` } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const s = ((await r.json()) as { settings?: SongSettingsMap }).settings ?? {};
    console.log(`song settings from ${url}: ${Object.keys(s).length} songs`);
    return s;
  } catch (e) {
    console.warn(`song settings not read from ${url}: ${e instanceof Error ? e.message : e}`);
    return undefined;
  }
}

async function head(path: string): Promise<string> {
  const f = await open(path);
  try {
    const buf = Buffer.alloc(2048);
    const { bytesRead } = await f.read(buf, 0, buf.length, 0);
    return buf.subarray(0, bytesRead).toString("utf8");
  } finally {
    await f.close();
  }
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const cfg = config();
  const flags = new Set(args.filter((a) => a.startsWith("--")));
  const files: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--ref") {
      const ref = args[++i]?.toUpperCase();
      const f = env(`POPPITCH_REF_${ref}`, "");
      if (!f) throw new Error(`POPPITCH_REF_${ref} is not set in .env`);
      files.push(isAbsolute(f) ? f : join(cfg.tracksDir, f));
    } else if (!a.startsWith("--")) {
      files.push(existsSync(a) ? resolve(a) : join(cfg.tracksDir, a));
    }
  }
  if (flags.has("--all")) {
    for (const f of pickScores(await readdir(cfg.tracksDir))) {
      const p = join(cfg.tracksDir, f);
      if (/\.xml$/i.test(f) && !isMusicXml(await head(p))) continue;
      files.push(p);
    }
  }
  if (flags.has("--index-only")) {
    const idx = await rebuildIndex(cfg);
    console.log(`index.json: ${idx.songs.length} songs`);
    return 0;
  }
  if (!files.length) {
    console.error(
      "Usage: npm run import -- <file...> | --all | --ref A [--no-audio] [--keep-audio] [--allow-offset] [--no-settings]",
    );
    return 2;
  }
  const opts = {
    audio: !flags.has("--no-audio"),
    allowOffset: flags.has("--allow-offset"),
    keepAudio: flags.has("--keep-audio"),
    settings: flags.has("--no-settings") ? undefined : await serverSettings(),
  };
  const results: (ImportResult | { file: string; error: string })[] = [];
  for (const f of files) {
    const t0 = Date.now();
    try {
      const r = await importScore(cfg, f, opts);
      results.push(r);
      console.log(
        `${r.status.padEnd(7)} ${r.id}  parts ${r.singable}/${r.parts}  notes ${r.notes}  occ ${r.occurrences}  warnings ${r.warnings}  ${((Date.now() - t0) / 1000).toFixed(1)}s`,
      );
      for (const e of r.errors) console.log(`        error: ${e}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      results.push({ file: f, error: msg });
      console.log(`failed  ${f}: ${msg}`);
      if (!flags.has("--all") && files.length === 1) break;
    }
  }
  const idx = await rebuildIndex(cfg);
  const count = (s: string) => results.filter((r) => "status" in r && r.status === s).length;
  const failed = results.filter((r) => "error" in r).length;
  console.log(
    `\n${results.length} processed: ${count("ok")} ok, ${count("warning")} warning, ${count("error")} error, ${failed} failed. index.json: ${idx.songs.length} songs.`,
  );
  return failed || count("error") ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
