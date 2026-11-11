#!/usr/bin/env node
/**
 * npm run uploads:fetch — copies the takes singers sent ("Envoyer à l'organisateur") from the
 * server's write-only drop box (<root>/appdata/<name>/uploads) to out/uploads/ (ignored by git),
 * then lists what is new. Files stay on the server (remove them there when done).
 */
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { env } from "./env";
import { runOk } from "./exec";

const ROOT = resolve(import.meta.dirname, "../../..");

async function main(): Promise<number> {
  const host = env("POPPITCH_VIBE_HOST", "");
  const root = env("POPPITCH_VIBE_ROOT", "");
  const name = env("POPPITCH_VIBE_NAME", "poppitch");
  if (!host || !root) {
    console.error("Set POPPITCH_VIBE_HOST and POPPITCH_VIBE_ROOT in .env.");
    return 2;
  }
  const local = join(ROOT, "out/uploads");
  mkdirSync(local, { recursive: true });
  const before = new Set(readdirSync(local));
  await runOk("rsync", [
    "-a",
    "--chmod=F600",
    "-e",
    "ssh -o BatchMode=yes",
    `${host}:${join(root, "appdata", name, "uploads")}/`,
    `${local}/`,
  ]);
  const files = readdirSync(local)
    .filter((f) => f.endsWith(".zip"))
    .sort();
  for (const f of files) {
    let info = "";
    try {
      const zip = unzipSync(new Uint8Array(readFileSync(join(local, f))));
      const sent = zip["sent.json"]
        ? (JSON.parse(strFromU8(zip["sent.json"])) as {
            comment?: string;
            takes?: { song: string; part: string; audio: boolean }[];
          })
        : null;
      info = (sent?.takes ?? [])
        .map((x) => `${x.song}/${x.part}${x.audio ? " +audio" : ""}`)
        .join(", ");
      if (sent?.comment) info += ` — « ${sent.comment} »`;
    } catch (e) {
      info = `unreadable: ${e instanceof Error ? e.message : String(e)}`;
    }
    console.log(`${before.has(f) ? " " : "*"} ${f}  ${info}`);
  }
  console.log(`\n${files.length} file(s) in out/uploads (* = new).`);
  return 0;
}

main().then(
  (c) => process.exit(c),
  (e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
