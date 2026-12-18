#!/usr/bin/env node
/**
 * npm run upload -- [--url https://…] [--token …] [--prune] [--dry-run]
 *
 * Sends the song packages made by `npm run import` (POPPITCH_ARRANGEMENTS_DIR) to a PopPitch
 * server over HTTPS, with the server's API token: only the files that changed are sent, the
 * songs first and index.json last, so singers never see a song before its files are there.
 * --prune also deletes, on the server, the songs and files that are no longer here.
 *
 * Settings: --url / POPPITCH_URL (the app's address) and --token / POPPITCH_API_TOKEN (printed by
 * the server on its first start), from the command line, the environment or .env.
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { config, env } from "./env";

interface Remote {
  size: number;
  sha256: string;
}

function arg(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

async function walk(dir: string, out: string[] = []): Promise<string[]> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".")) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) await walk(p, out);
    else if (e.isFile()) out.push(p);
  }
  return out;
}

const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const url = (arg(args, "--url") ?? env("POPPITCH_URL", "")).replace(/\/$/, "");
  const token = arg(args, "--token") ?? env("POPPITCH_API_TOKEN", "");
  const dry = args.includes("--dry-run");
  const prune = args.includes("--prune");
  if (!url || !token) {
    console.error(
      "Usage: npm run upload -- --url https://your.server --token <API token> [--prune] [--dry-run]\n" +
        "(or POPPITCH_URL and POPPITCH_API_TOKEN in the environment or .env)",
    );
    return 2;
  }
  const base = resolve(config().arrangementsDir);
  const indexFile = join(base, "index.json");
  if (!existsSync(indexFile)) {
    console.error(`No index.json in ${base}: import songs first (npm run import).`);
    return 2;
  }
  const index = JSON.parse(await readFile(indexFile, "utf8")) as { songs: { id: string }[] };

  // What should be on the server: the songs of index.json (not their import reports), the
  // shared sound font, then index.json itself.
  const local: string[] = [];
  for (const s of index.songs)
    for (const f of await walk(join(base, s.id)))
      if (!f.endsWith(`${sep}import-report.json`)) local.push(f);
  if (existsSync(join(base, "soundfont"))) local.push(...(await walk(join(base, "soundfont"))));
  const rel = (f: string) => relative(base, f).split(sep).join("/");

  const headers = { Authorization: `Bearer ${token}` };
  const call = async (method: string, path: string, body?: Uint8Array) => {
    const r = await fetch(`${url}/api/packages${path}`, {
      method,
      headers: body ? { ...headers, "Content-Type": "application/octet-stream" } : headers,
      body,
    });
    if (!r.ok) {
      const msg = await r.text().catch(() => "");
      throw new Error(`${method} ${path}: HTTP ${r.status} ${msg}`);
    }
    return r;
  };

  const remote = ((await (await call("GET", "")).json()) as { files: Record<string, Remote> })
    .files;
  let sent = 0;
  let bytes = 0;
  const put = async (file: string, force = false) => {
    const data = await readFile(file);
    const r = remote[rel(file)];
    if (!force && r && r.size === data.length) {
      const h = createHash("sha256").update(data).digest("hex");
      if (h === r.sha256) return;
    }
    console.log(`${dry ? "[dry-run] " : ""}send ${rel(file)} (${mb(data.length)})`);
    sent++;
    bytes += data.length;
    if (!dry) await call("PUT", `/${rel(file)}`, data);
  };
  for (const f of local) await put(f);
  await put(indexFile, true);

  let removed = 0;
  if (prune) {
    const keep = new Set([...local.map(rel), "index.json"]);
    const stale = Object.keys(remote).filter((r) => !keep.has(r));
    // Whole songs first (one request each), then stray files in the songs that stay.
    const songs = new Set(index.songs.map((s) => s.id));
    const gone = new Set(
      stale.map((r) => r.split("/")[0]!).filter((d) => !songs.has(d) && d !== "soundfont"),
    );
    for (const d of gone) {
      console.log(`${dry ? "[dry-run] " : ""}delete ${d}/`);
      if (!dry) await call("DELETE", `/${d}`);
      removed++;
    }
    for (const r of stale.filter((r) => !gone.has(r.split("/")[0]!))) {
      console.log(`${dry ? "[dry-run] " : ""}delete ${r}`);
      if (!dry) await call("DELETE", `/${r}`);
      removed++;
    }
  } else {
    const extra = Object.keys(remote).filter(
      (r) => r !== "index.json" && !local.some((f) => rel(f) === r),
    ).length;
    if (extra)
      console.log(`${extra} file(s) on the server are no longer here (--prune deletes them).`);
  }
  console.log(
    `${dry ? "[dry-run] " : ""}${index.songs.length} songs: ${sent} file(s) sent (${mb(bytes)})` +
      (prune ? `, ${removed} deleted` : "") +
      ".",
  );
  return 0;
}

main().then(
  (code) => process.exit(code),
  (e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
