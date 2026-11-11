import { mkdtemp, readFile, writeFile, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { run, runOk } from "./exec";

export interface Exports {
  dir: string;
  musicxml: string;
  midi: Uint8Array;
  mpos: string;
  musescoreVersion: string;
}

const ENV = { QT_QPA_PLATFORM: "offscreen" };

export async function musescoreVersion(bin: string): Promise<string> {
  const r = await run(bin, ["--version"], { env: ENV, timeoutMs: 60_000 });
  const m = /(\d+\.\d+(?:\.\d+)?)/.exec(r.stdout + r.stderr);
  return m ? m[1]! : "unknown";
}

/**
 * Copies the source to a temp dir (the source folder is never written to) and runs
 * one MuseScore job exporting MusicXML, MIDI and measure positions.
 */
export async function exportScore(bin: string, source: string): Promise<Exports> {
  const dir = await mkdtemp(join(tmpdir(), "poppitch-"));
  const ext = extname(source).toLowerCase();
  const input = join(dir, `score${ext}`);
  await copyFile(source, input);
  const out = (e: string) => join(dir, `score.${e}`);
  const job = [{ in: input, out: [out("musicxml"), out("mid"), out("mpos")] }];
  const jobFile = join(dir, "job.json");
  await writeFile(jobFile, JSON.stringify(job));
  await runOk(bin, ["-j", jobFile], { env: ENV, timeoutMs: 300_000 });
  const [musicxml, midi, mpos, version] = await Promise.all([
    readFile(out("musicxml"), "utf8"),
    readFile(out("mid")),
    readFile(out("mpos"), "utf8").catch(() => ""),
    musescoreVersion(bin),
  ]);
  return { dir, musicxml, midi: new Uint8Array(midi), mpos, musescoreVersion: version };
}

export function baseName(p: string): string {
  return basename(p);
}
