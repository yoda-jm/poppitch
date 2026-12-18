import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { link, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { BasicMIDI, SoundBankLoader } from "spessasynth_core";
import {
  IndexSchema,
  ManifestSchema,
  OverridesSchema,
  SCHEMA_VERSION,
  TimelineSchema,
  parseOrThrow,
  type Index,
  type Manifest,
  type Overrides,
  type SongSettingsMap,
  type Timeline,
} from "@poppitch/schema";
import { build, cleanFileTitle, slugify, type BuildReport } from "./build";
import type { ImporterConfig } from "./env";
import { parseMidi } from "./midi";
import { parseMpos } from "./mpos";
import { exportScore } from "./mscore";
import { parseMusicXml } from "./musicxml";
import {
  fluidsynthVersion,
  renderParams,
  renderSong,
  SAMPLE_RATE,
  slowName,
  type RenderOutput,
} from "./render";

export const IMPORTER_VERSION = "0.1.0";

export interface ImportOptions {
  audio: boolean;
  allowOffset: boolean;
  /**
   * Reuse the audio of the package already published under the same id when it was rendered
   * from the same source file with the same parts (re-import after timeline-only changes).
   */
  keepAudio?: boolean;
  /** The admins' song settings from the server (parts they made singable or not). */
  settings?: SongSettingsMap;
}

/** Audio of the existing package, if it can be reused for this import (see keepAudio). */
async function reusableAudio(
  dir: string,
  sourceSha: string,
  singable: string[],
): Promise<Manifest | null> {
  const p = join(dir, "manifest.json");
  if (!existsSync(p)) return null;
  try {
    const m = parseOrThrow(ManifestSchema, JSON.parse(await readFile(p, "utf8")), p);
    if (m.source.sha256 !== sourceSha || !m.audio) return null;
    const have = m.parts.filter((x) => x.audio).map((x) => x.id);
    if (have.join() !== singable.join()) return null;
    if (m.parts.some((x) => x.audio && !x.audio.slow?.length)) return null;
    const files = [
      m.audio.full.path,
      ...m.parts.flatMap((x) =>
        x.audio
          ? [
              x.audio.part.path,
              x.audio.minus.path,
              ...(x.audio.slow ?? []).flatMap((s) => [s.part.path, s.minus.path]),
            ]
          : [],
      ),
    ];
    return files.every((f) => existsSync(join(dir, f))) ? m : null;
  } catch {
    return null;
  }
}

export interface ImportResult {
  id: string;
  title: string;
  status: "ok" | "warning" | "error";
  parts: number;
  singable: number;
  notes: number;
  occurrences: number;
  warnings: number;
  errors: string[];
  outDir: string | null;
}

async function loadOverrides(cfg: ImporterConfig, keys: string[]): Promise<Overrides | null> {
  for (const k of keys) {
    const p = join(cfg.overridesDir, `${k}.json`);
    if (existsSync(p))
      return parseOrThrow(OverridesSchema, JSON.parse(await readFile(p, "utf8")), p);
  }
  return null;
}

/** fileKey of the package currently stored under `id`, or null if none. */
async function ownerOf(cfg: ImporterConfig, id: string): Promise<string | null> {
  const p = join(cfg.arrangementsDir, id, "manifest.json");
  if (!existsSync(p)) return null;
  try {
    const m = JSON.parse(await readFile(p, "utf8")) as { source?: { fileKey?: string } };
    return m.source?.fileKey ?? "";
  } catch {
    return "";
  }
}

function sha256(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

export async function importScore(
  cfg: ImporterConfig,
  source: string,
  opts: ImportOptions,
): Promise<ImportResult> {
  const fileBase = basename(source);
  const sourceBytes = new Uint8Array(await readFile(source));
  const ex = await exportScore(cfg.mscore, source);
  try {
    const xml = parseMusicXml(ex.musicxml);
    const midi = parseMidi(ex.midi);
    const mpos = parseMpos(ex.mpos);
    let overrides = await loadOverrides(cfg, [slugify(cleanFileTitle(fileBase))]);
    if (!overrides && xml.title) overrides = await loadOverrides(cfg, [slugify(xml.title)]);
    let b = build(xml, midi, mpos, fileBase, overrides);
    const adminParts = opts.settings?.[b.id]?.parts;
    if (adminParts) b = build(xml, midi, mpos, fileBase, overrides, adminParts);
    const unrolledJump = new Set(b.report.measureOrder).size < b.report.measureOrder.length;
    const sourceText = /\.(musicxml|xml)$/i.test(fileBase)
      ? new TextDecoder().decode(sourceBytes)
      : "";
    if (/(dalsegno|dacapo)=/.test(sourceText) && !unrolledJump) {
      b.report.warnings.push(
        "The score has D.S./D.C. jumps that MuseScore does not restore from MusicXML; import the .mscz to unroll them",
      );
    }
    const report: BuildReport & {
      render?: Omit<RenderOutput, "files" | "midiFiles">;
      audioReused?: boolean;
    } = b.report;
    // Another score with the same title already owns this id: use the file name instead.
    const fileKey = slugify(cleanFileTitle(fileBase));
    if (
      !overrides?.id &&
      (await ownerOf(cfg, b.id)) !== null &&
      (await ownerOf(cfg, b.id)) !== fileKey
    ) {
      const takenId = b.id;
      b.id = fileKey === takenId ? `${fileKey}-${sha256(sourceBytes).slice(0, 6)}` : fileKey;
      b.title = cleanFileTitle(fileBase);
      report.warnings.push(
        "Another score has the same title: id and title taken from the file name",
      );
    }
    const finalDir = join(cfg.arrangementsDir, b.id);
    const tmpDir = join(cfg.arrangementsDir, `.tmp-${b.id}-${process.pid}`);
    await rm(tmpDir, { recursive: true, force: true });
    await mkdir(join(tmpDir, "audio"), { recursive: true });

    let audio: Manifest["audio"] = null;
    const partAudio = new Map<string, NonNullable<Manifest["parts"][number]["audio"]>>();
    let duration =
      Math.max(b.lastNoteEndSeconds, b.measures[b.measures.length - 1]!.endSeconds) + 1;
    if (opts.audio && report.status !== "error") {
      const allTracks = b.partDecisions.flatMap((d) => d.midiTracks);
      const singable = new Map(
        b.partDecisions.filter((d) => d.singable).map((d) => [d.id, d.midiTracks]),
      );
      const singableTracks = new Set([...singable.values()].flat());
      const prev = opts.keepAudio
        ? await reusableAudio(join(cfg.arrangementsDir, b.id), sha256(sourceBytes), [
            ...singable.keys(),
          ])
        : null;
      if (prev) {
        // Hard links: the old package keeps its files until the new one replaces it.
        const from = join(cfg.arrangementsDir, b.id, "audio");
        for (const f of await readdir(from)) await link(join(from, f), join(tmpDir, "audio", f));
        const params = await renderParams(
          cfg,
          ex.midi,
          ex.dir,
          tmpDir,
          allTracks,
          singable,
          singableTracks,
        );
        audio = prev.audio ? { ...prev.audio, synth: params.synth } : null;
        for (const p of prev.parts)
          if (p.audio)
            partAudio.set(p.id, {
              ...p.audio,
              midi: {
                part: params.midiFiles.get(`part-${p.id}`)!,
                minus: params.midiFiles.get(`minus-${p.id}`)!,
              },
            });
        duration = prev.durationSeconds;
        report.audioReused = true;
      }
      const r = prev
        ? null
        : await renderSong(cfg, ex.midi, ex.dir, tmpDir, allTracks, singable, singableTracks);
      if (r) {
        const { files, midiFiles, ...rest } = r;
        report.render = rest;
        for (const f of r.failures) {
          if (f.includes("onset") && !opts.allowOffset) report.errors.push(f);
          else report.warnings.push(f);
        }
        duration = r.durationSeconds;
        audio = {
          full: files.get("full")!,
          codec: "mp3",
          sampleRate: SAMPLE_RATE,
          channels: 1,
          renderer: {
            engine: `fluidsynth ${await fluidsynthVersion(cfg)}`,
            soundfont: basename(cfg.soundfont).replace(/\.(sf2|sf3)$/i, ""),
            voiceProgram: cfg.voiceProgram,
          },
          synth: r.synth,
        };
        for (const id of singable.keys()) {
          partAudio.set(id, {
            part: files.get(`part-${id}`)!,
            minus: files.get(`minus-${id}`)!,
            slow: r.slowRates.map((rate) => ({
              rate,
              part: files.get(slowName(rate, `part-${id}`))!,
              minus: files.get(slowName(rate, `minus-${id}`))!,
            })),
            midi: { part: midiFiles.get(`part-${id}`)!, minus: midiFiles.get(`minus-${id}`)! },
          });
        }
      }
    }
    report.status = report.errors.length ? "error" : report.warnings.length ? "warning" : "ok";

    const timeline: Timeline = { schemaVersion: SCHEMA_VERSION, parts: b.timeline };
    const manifestBody: Omit<Manifest, "contentHash"> = {
      schemaVersion: SCHEMA_VERSION,
      id: b.id,
      title: b.title,
      source: {
        sha256: sha256(sourceBytes),
        fileKey,
        musescoreVersion: ex.musescoreVersion,
        importerVersion: IMPORTER_VERSION,
      },
      tuningA4Hz: 440,
      durationSeconds: duration,
      key: b.key,
      tempoMap: b.tempoMap,
      measures: b.measures,
      beats: b.beats,
      parts: b.parts.map((p) => ({ ...p, audio: partAudio.get(p.id) ?? null })),
      audio,
    };
    const timelineJson = JSON.stringify(timeline);
    const audioHashes = [...partAudio.values()]
      .flatMap((a) => [a.part.bytes, a.minus.bytes])
      .join(",");
    const contentHash = `sha256:${sha256(JSON.stringify(manifestBody) + timelineJson + audioHashes).slice(0, 16)}`;
    const manifest: Manifest = { ...manifestBody, contentHash };
    parseOrThrow(ManifestSchema, manifest, "manifest");
    parseOrThrow(TimelineSchema, timeline, "timeline");

    await writeFile(join(tmpDir, "import-report.json"), JSON.stringify(report, null, 2));
    const notes = Object.values(b.timeline).reduce((s, p) => s + p.notes.length, 0);
    const result: ImportResult = {
      id: b.id,
      title: b.title,
      status: report.status,
      parts: b.parts.length,
      singable: b.parts.filter((p) => p.singable).length,
      notes,
      occurrences: b.measures.length,
      warnings: report.warnings.length,
      errors: report.errors,
      outDir: null,
    };
    if (report.status === "error") {
      // Keep the report for inspection, never publish a broken package.
      const failDir = join(cfg.arrangementsDir, ".failed", b.id);
      await rm(failDir, { recursive: true, force: true });
      await mkdir(join(cfg.arrangementsDir, ".failed"), { recursive: true });
      await rename(tmpDir, failDir);
      return result;
    }
    await writeFile(join(tmpDir, "manifest.json"), JSON.stringify(manifest, null, 1));
    await writeFile(join(tmpDir, "timeline.json"), timelineJson);
    await rm(finalDir, { recursive: true, force: true });
    await rename(tmpDir, finalDir);
    result.outDir = finalDir;
    return result;
  } finally {
    await rm(ex.dir, { recursive: true, force: true });
  }
}

const toArrayBuffer = (b: Uint8Array): ArrayBuffer =>
  b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

/**
 * Sound font for renders made in the app: the configured one, keeping only the presets that
 * the published MIDI files use (whole presets, so any song re-rendered keeps the same sound).
 * Written under `soundfont/<hash>.sf2`; older versions are removed.
 */
async function buildSoundfont(
  cfg: ImporterConfig,
  midiPaths: string[],
): Promise<Index["soundfont"]> {
  const dir = join(cfg.arrangementsDir, "soundfont");
  if (!midiPaths.length || !existsSync(cfg.soundfont)) return undefined;
  const bank = SoundBankLoader.fromArrayBuffer(toArrayBuffer(await readFile(cfg.soundfont)));
  const used = new Set<unknown>();
  for (const p of midiPaths) {
    const midi = BasicMIDI.fromArrayBuffer(toArrayBuffer(await readFile(p)), basename(p));
    for (const preset of midi.getUsedProgramsAndKeys(bank).keys()) used.add(preset);
  }
  for (const preset of [...bank.presets]) if (!used.has(preset)) bank.deletePreset(preset);
  bank.removeUnusedElements();
  const data = new Uint8Array(bank.writeSF2());
  const name = `${sha256(data).slice(0, 16)}.sf2`;
  await mkdir(dir, { recursive: true });
  for (const f of await readdir(dir)) if (f !== name) await rm(join(dir, f), { force: true });
  if (!existsSync(join(dir, name))) await writeFile(join(dir, name), data);
  return { path: `soundfont/${name}`, bytes: data.byteLength };
}

/** Rebuilds index.json from every package's manifest (I02 step 10). */
export async function rebuildIndex(cfg: ImporterConfig): Promise<Index> {
  await mkdir(cfg.arrangementsDir, { recursive: true });
  const songs: Index["songs"] = [];
  const midiPaths: string[] = [];
  for (const d of await readdir(cfg.arrangementsDir, { withFileTypes: true })) {
    if (!d.isDirectory() || d.name.startsWith(".") || d.name === "soundfont") continue;
    const mp = join(cfg.arrangementsDir, d.name, "manifest.json");
    if (!existsSync(mp)) continue;
    const m = parseOrThrow(ManifestSchema, JSON.parse(await readFile(mp, "utf8")), mp);
    const tl = join(cfg.arrangementsDir, d.name, "timeline.json");
    const tlBytes = existsSync(tl) ? (await readFile(tl)).length : 0;
    for (const p of m.parts)
      if (p.audio?.midi)
        for (const f of [p.audio.midi.part, p.audio.midi.minus])
          if (existsSync(join(cfg.arrangementsDir, d.name, f)))
            midiPaths.push(join(cfg.arrangementsDir, d.name, f));
    const audioBytes =
      (m.audio?.full.bytes ?? 0) +
      m.parts.reduce((s, p) => s + (p.audio ? p.audio.part.bytes + p.audio.minus.bytes : 0), 0);
    songs.push({
      id: m.id,
      title: m.title,
      durationSeconds: m.durationSeconds,
      parts: m.parts.map((p) => ({
        id: p.id,
        label: p.label,
        singable: p.singable,
        ...(p.rhythm ? { rhythm: true } : {}),
      })),
      contentHash: m.contentHash,
      downloadBytes: tlBytes + audioBytes,
    });
  }
  songs.sort((a, b) => a.title.localeCompare(b.title, "fr"));
  const soundfont = await buildSoundfont(cfg, midiPaths);
  const index: Index = {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    songs,
    ...(soundfont ? { soundfont } : {}),
  };
  parseOrThrow(IndexSchema, index, "index");
  await writeFile(join(cfg.arrangementsDir, "index.json"), JSON.stringify(index, null, 1));
  return index;
}
