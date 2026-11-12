/** Audio rendering from the score MIDI (specs/increments/I03). */
import { mkdir, readFile, writeFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { decodeWav, encodeWav, firstOnsetSeconds } from "@poppitch/core";
import type { AudioFile } from "@poppitch/schema";
import { parseMidi, rewriteMidi, TempoMap } from "./midi";
import { run, runOk } from "./exec";
import type { ImporterConfig } from "./env";

export const SAMPLE_RATE = 44100;
/**
 * Slowed-down practice renders (part + minus per singable part), from the same MIDI with
 * scaled tempos: exact pitch, natural piano, and audio time = performance time / rate.
 */
export const SLOW_RATES = [0.75, 0.5] as const;
export const slowName = (rate: number, base: string) => `slow${Math.round(rate * 100)}-${base}`;

export interface RenderJob {
  name: string;
  keepTracks: Set<number>;
  rate?: number;
}

export interface RenderOutput {
  files: Map<string, AudioFile>;
  durationSeconds: number;
  checks: {
    name: string;
    /** First MIDI note of this render, seconds. */
    expectedSeconds: number | null;
    /** First sample above −60 dBFS minus the expected time, ms (render latency). */
    renderLatencyMs: number | null;
    onsetSeconds: number | null;
    decodedOnsetSeconds: number | null;
    offsetMs: number | null;
  }[];
  sumResidualDb: Record<string, number>;
  failures: string[];
  trimmedMs: number;
  slowRates: number[];
  /** How to reproduce the published files from the MIDI (renders made in the app). */
  synth: SynthParams;
  /** MIDI of each part / minus render at 100 %, relative to the package. */
  midiFiles: Map<string, string>;
}

export interface SynthParams {
  sampleRate: number;
  synthGain: number;
  gain: number;
  trimSamples: number;
}

/** FluidSynth master gain used for every render (`-g`). */
export const SYNTH_GAIN = 0.5;

async function renderWav(
  cfg: ImporterConfig,
  midiPath: string,
  wavPath: string,
): Promise<Float32Array> {
  await runOk(
    cfg.fluidsynth,
    [
      "-n",
      "-i",
      "-q",
      "-R",
      "0",
      "-C",
      "0",
      "-g",
      String(SYNTH_GAIN),
      "-r",
      String(SAMPLE_RATE),
      "-T",
      "wav",
      "-O",
      "s16",
      "-F",
      wavPath,
      cfg.soundfont,
      midiPath,
    ],
    { timeoutMs: 600_000 },
  );
  return decodeWav(new Uint8Array(await readFile(wavPath))).samples;
}

async function decodeWithFfmpeg(
  cfg: ImporterConfig,
  path: string,
  wavOut: string,
): Promise<Float32Array> {
  await runOk(cfg.ffmpeg, [
    "-v",
    "error",
    "-y",
    "-i",
    path,
    "-ac",
    "1",
    "-ar",
    String(SAMPLE_RATE),
    "-c:a",
    "pcm_s16le",
    wavOut,
  ]);
  return decodeWav(new Uint8Array(await readFile(wavOut))).samples;
}

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]!);
    }),
  );
}

/**
 * Renders `full` plus a solo and a minus file per singable part. One common gain for
 * the whole song so that part + minus = full (I03 pipeline step 3).
 */
/** The renders of a song: the full mix, and for each singable part the part and the rest. */
export function renderJobs(
  allTracks: number[],
  singableTracks: Map<string, number[]>,
): RenderJob[] {
  const jobs: RenderJob[] = [{ name: "full", keepTracks: new Set(allTracks) }];
  for (const [id, tracks] of singableTracks) {
    jobs.push({ name: `part-${id}`, keepTracks: new Set(tracks) });
    jobs.push({
      name: `minus-${id}`,
      keepTracks: new Set(allTracks.filter((t) => !tracks.includes(t))),
    });
  }
  return jobs;
}

/** Publishes the 100 % MIDI of every part / minus render under `midi/` (renders in the app). */
async function writeMidis(
  midi: Uint8Array,
  jobs: readonly RenderJob[],
  allSingableTracks: Set<number>,
  program: number,
  outDir: string,
): Promise<Map<string, string>> {
  await mkdir(join(outDir, "midi"), { recursive: true });
  const files = new Map<string, string>();
  for (const j of jobs) {
    if (j.name === "full") continue;
    const rel = `midi/${j.name}.mid`;
    await writeFile(join(outDir, rel), rewriteMidi(midi, j.keepTracks, allSingableTracks, program));
    files.set(j.name, rel);
  }
  return files;
}

/**
 * For a package whose audio is reused (--keep-audio): the MIDI files and the synth parameters,
 * from one render of the full mix (same gain; trim from its render latency).
 */
export async function renderParams(
  cfg: ImporterConfig,
  midi: Uint8Array,
  workDir: string,
  outDir: string,
  allTracks: number[],
  singableTracks: Map<string, number[]>,
  allSingableTracks: Set<number>,
): Promise<{ synth: SynthParams; midiFiles: Map<string, string> }> {
  const jobs = renderJobs(allTracks, singableTracks);
  const midiFiles = await writeMidis(midi, jobs, allSingableTracks, cfg.voiceProgram, outDir);
  const mid = join(workDir, "full.mid");
  await writeFile(mid, rewriteMidi(midi, new Set(allTracks), allSingableTracks, cfg.voiceProgram));
  const full = await renderWav(cfg, mid, join(workDir, "full.raw.wav"));
  let peak = 0;
  for (const v of full) peak = Math.max(peak, Math.abs(v));
  const gain = peak > 0 ? Math.pow(10, -1 / 20) / peak : 1;
  const parsed = parseMidi(midi);
  const tmap = new TempoMap(parsed.tempos, parsed.division);
  let first = Infinity;
  for (const t of allTracks)
    for (const n of parsed.tracks[t]?.notes ?? []) first = Math.min(first, n.tick);
  let trim = 0;
  if (Number.isFinite(first)) {
    const exp = tmap.seconds(first);
    let i = 0;
    while (i < full.length && Math.abs(full[i]! * gain) <= 1e-3) i++;
    if (i < full.length) trim = Math.max(0, Math.round((i / SAMPLE_RATE - exp) * SAMPLE_RATE));
  }
  return {
    synth: { sampleRate: SAMPLE_RATE, synthGain: SYNTH_GAIN, gain, trimSamples: trim },
    midiFiles,
  };
}

export async function renderSong(
  cfg: ImporterConfig,
  midi: Uint8Array,
  workDir: string,
  outDir: string,
  allTracks: number[],
  singableTracks: Map<string, number[]>,
  allSingableTracks: Set<number>,
): Promise<RenderOutput> {
  const jobs = renderJobs(allTracks, singableTracks);
  const raw = new Map<string, Float32Array>();
  const midiFiles = await writeMidis(midi, jobs, allSingableTracks, cfg.voiceProgram, outDir);
  await pool(jobs, 3, async (j) => {
    const mid = join(workDir, `${j.name}.mid`);
    await writeFile(mid, rewriteMidi(midi, j.keepTracks, allSingableTracks, cfg.voiceProgram));
    raw.set(j.name, await renderWav(cfg, mid, join(workDir, `${j.name}.raw.wav`)));
  });
  const full = raw.get("full")!;
  let peak = 0;
  for (const v of full) peak = Math.max(peak, Math.abs(v));
  const gain = peak > 0 ? Math.pow(10, -1 / 20) / peak : 1;
  const length = full.length;
  const processed = new Map<string, Float32Array>();
  for (const [name, x] of raw) {
    const y = new Float32Array(length);
    for (let i = 0; i < Math.min(length, x.length); i++) y[i] = x[i]! * gain;
    processed.set(name, y);
  }
  // Sum check: part + minus vs full.
  const sumResidualDb: Record<string, number> = {};
  const failures: string[] = [];
  const fullP = processed.get("full")!;
  let eFull = 0;
  for (const v of fullP) eFull += v * v;
  for (const id of singableTracks.keys()) {
    const a = processed.get(`part-${id}`)!;
    const b = processed.get(`minus-${id}`)!;
    let eRes = 0;
    for (let i = 0; i < length; i++) {
      const r = a[i]! + b[i]! - fullP[i]!;
      eRes += r * r;
    }
    const db = 10 * Math.log10((eRes + 1e-20) / (eFull + 1e-20));
    sumResidualDb[id] = Math.round(db * 10) / 10;
    if (db > -40) failures.push(`sum check for ${id}: residual ${db.toFixed(1)} dB > −40 dB`);
  }
  // Expected first note per render, from the MIDI itself.
  const parsed = parseMidi(midi);
  const tmap = new TempoMap(parsed.tempos, parsed.division);
  const expected = new Map<string, number | null>();
  for (const j of jobs) {
    let first = Infinity;
    for (const t of j.keepTracks)
      for (const n of parsed.tracks[t]?.notes ?? []) first = Math.min(first, n.tick);
    expected.set(j.name, Number.isFinite(first) ? tmap.seconds(first) : null);
  }
  const firstSoundOf = (y: Float32Array): number | null => {
    for (let i = 0; i < y.length; i++) if (Math.abs(y[i]!) > 1e-3) return i / SAMPLE_RATE;
    return null;
  };
  const latencies: number[] = [];
  for (const [name, y] of processed) {
    const exp = expected.get(name);
    const fs = firstSoundOf(y);
    if (exp != null && fs !== null) latencies.push(fs - exp);
  }
  latencies.sort((a, b) => a - b);
  const trimSeconds = latencies.length ? Math.max(0, latencies[latencies.length >> 1]!) : 0;
  const trim = Math.round(trimSeconds * SAMPLE_RATE);
  if (trim > 0) for (const [name, y] of processed) processed.set(name, y.subarray(trim));
  // Encode + offset check.
  const files = new Map<string, AudioFile>();
  const checks: RenderOutput["checks"] = [];
  await pool([...processed.keys()], 3, async (name) => {
    const y = processed.get(name)!;
    const wav = join(workDir, `${name}.wav`);
    await writeFile(wav, encodeWav(y, SAMPLE_RATE));
    const rel = `audio/${name}.mp3`;
    const mp3 = join(outDir, rel);
    await runOk(cfg.lame, ["--quiet", "-b", "96", "-m", "m", wav, mp3]);
    const onset = firstOnsetSeconds(y, SAMPLE_RATE);
    const back = await decodeWithFfmpeg(cfg, mp3, join(workDir, `${name}.back.wav`));
    const backOnset = firstOnsetSeconds(back, SAMPLE_RATE);
    const offsetMs = onset !== null && backOnset !== null ? (backOnset - onset) * 1000 : null;
    const firstSound = firstSoundOf(y);
    const exp = expected.get(name) ?? null;
    const renderLatencyMs = exp !== null && firstSound !== null ? (firstSound - exp) * 1000 : null;
    if (renderLatencyMs !== null && Math.abs(renderLatencyMs) > 5) {
      failures.push(`${name}: render onset off by ${renderLatencyMs.toFixed(1)} ms vs MIDI`);
    }
    checks.push({
      name,
      expectedSeconds: exp,
      renderLatencyMs,
      onsetSeconds: onset,
      decodedOnsetSeconds: backOnset,
      offsetMs,
    });
    if (offsetMs !== null && Math.abs(offsetMs) > 5)
      failures.push(`${name}: decoded onset off by ${offsetMs.toFixed(1)} ms`);
    files.set(name, { path: rel, firstOnsetSeconds: onset, bytes: (await stat(mp3)).size });
  });
  // Slow renders: same gain and trim (the render latency does not depend on the tempo),
  // one file at a time to keep memory bounded.
  const slowJobs: RenderJob[] = [];
  for (const rate of SLOW_RATES)
    for (const j of jobs)
      if (j.name !== "full") slowJobs.push({ ...j, name: slowName(rate, j.name), rate });
  await pool(slowJobs, 3, async (j) => {
    const rate = j.rate!;
    const mid = join(workDir, `${j.name}.mid`);
    await writeFile(
      mid,
      rewriteMidi(midi, j.keepTracks, allSingableTracks, cfg.voiceProgram, rate),
    );
    const x = await renderWav(cfg, mid, join(workDir, `${j.name}.raw.wav`));
    const len = Math.max(0, Math.min(x.length, Math.ceil(length / rate) + SAMPLE_RATE) - trim);
    const y = new Float32Array(len);
    let peakY = 0;
    for (let i = 0; i < len; i++) {
      const v = (x[i + trim] ?? 0) * gain;
      y[i] = v;
      peakY = Math.max(peakY, Math.abs(v));
    }
    if (peakY > 1) failures.push(`${j.name}: clipping (peak ${peakY.toFixed(2)})`);
    const wav = join(workDir, `${j.name}.wav`);
    await writeFile(wav, encodeWav(y, SAMPLE_RATE));
    const rel = `audio/${j.name}.mp3`;
    await runOk(cfg.lame, ["--quiet", "-b", "96", "-m", "m", wav, join(outDir, rel)]);
    const base = j.name.slice(j.name.indexOf("-") + 1);
    const exp = expected.get(base);
    const firstSound = firstSoundOf(y);
    const expSlow = exp != null ? exp / rate : null;
    const renderLatencyMs =
      expSlow !== null && firstSound !== null ? (firstSound - expSlow) * 1000 : null;
    // Judged in performance time (what the singer and the highway see): audio ms × rate.
    if (renderLatencyMs !== null && Math.abs(renderLatencyMs * rate) > 5)
      failures.push(
        `${j.name}: render onset off by ${(renderLatencyMs * rate).toFixed(1)} ms (performance time) vs MIDI`,
      );
    files.set(j.name, {
      path: rel,
      firstOnsetSeconds: firstOnsetSeconds(y, SAMPLE_RATE),
      bytes: (await stat(join(outDir, rel))).size,
    });
  });
  checks.sort((a, b) => a.name.localeCompare(b.name));
  return {
    slowRates: [...SLOW_RATES],
    synth: { sampleRate: SAMPLE_RATE, synthGain: SYNTH_GAIN, gain, trimSamples: trim },
    midiFiles,
    files,
    durationSeconds: (length - trim) / SAMPLE_RATE,
    checks,
    sumResidualDb,
    failures,
    trimmedMs: trimSeconds * 1000,
  };
}

export async function fluidsynthVersion(cfg: ImporterConfig): Promise<string> {
  const r = await run(cfg.fluidsynth, ["--version"]);
  return /version\s+([\d.]+)/i.exec(r.stdout)?.[1] ?? "unknown";
}
