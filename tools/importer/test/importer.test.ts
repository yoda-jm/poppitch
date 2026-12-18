import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ManifestSchema, TimelineSchema, type Manifest, type Timeline } from "@poppitch/schema";
import { config, env } from "../src/env";
import { importScore, rebuildIndex } from "../src/import";
import { run } from "../src/exec";

const FIX = join(import.meta.dirname, "../../../fixtures/scores");
let out: string;
let hasMscore = false;

async function load(
  id: string,
): Promise<{ m: Manifest; t: Timeline; report: Record<string, unknown> }> {
  const dir = join(out, id);
  return {
    m: ManifestSchema.parse(JSON.parse(await readFile(join(dir, "manifest.json"), "utf8"))),
    t: TimelineSchema.parse(JSON.parse(await readFile(join(dir, "timeline.json"), "utf8"))),
    report: JSON.parse(await readFile(join(dir, "import-report.json"), "utf8")) as Record<
      string,
      unknown
    >,
  };
}

function cfg() {
  return { ...config(), arrangementsDir: out, overridesDir: join(out, "no-overrides") };
}

async function imp(name: string, audio = false) {
  return importScore(cfg(), join(FIX, `${name}.musicxml`), { audio, allowOffset: false });
}

beforeAll(async () => {
  out = await mkdtemp(join(tmpdir(), "poppitch-test-"));
  hasMscore =
    (
      await run(config().mscore, ["--version"], { env: { QT_QPA_PLATFORM: "offscreen" } }).catch(
        () => ({ code: 1 }),
      )
    ).code === 0;
});
afterAll(async () => {
  await rm(out, { recursive: true, force: true });
});

describe("importer on synthetic fixtures (I02-A1)", () => {
  it("basic-satb: 4 singable parts, ties merged, lyrics, timing at 120 bpm", async (ctx) => {
    if (!hasMscore) ctx.skip();
    const r = await imp("basic-satb", true);
    expect(r.status).toBe("ok");
    const { m, t } = await load(r.id);
    expect(m.parts.map((p) => p.label)).toEqual(["Soprano", "Alto", "Tenor", "Bass"]);
    expect(m.measures).toHaveLength(4);
    expect(m.measures[1]!.startSeconds).toBeCloseTo(2, 2);
    const s = t.parts.soprano!.notes;
    // 3 + (tied E5 merged) + 1 + 3 + 1 = 8 sounding events
    expect(s).toHaveLength(8);
    const tied = s[2]!;
    expect(tied.pitches).toEqual([76]);
    expect(tied.endSeconds - tied.startSeconds).toBeCloseTo(2, 2);
    expect(s[0]!.lyric?.text).toBe("la");
    expect(t.parts.bass!.notes[0]!.pitches).toEqual([45]);
    // Audio: part + minus files exist and full is referenced
    expect(m.audio?.full.path).toBe("audio/full.mp3");
    expect(existsSync(join(out, r.id, m.parts[0]!.audio!.part.path))).toBe(true);
    expect(m.beats.filter((b) => b.downbeat)).toHaveLength(4);
    // In-app renders: MIDI of part and minus, and how the published files were made from them.
    const midi = m.parts[0]!.audio!.midi!;
    expect(existsSync(join(out, r.id, midi.part))).toBe(true);
    expect(existsSync(join(out, r.id, midi.minus))).toBe(true);
    expect(m.audio?.synth).toMatchObject({ sampleRate: 44100, synthGain: 0.5 });
    expect(m.audio!.synth!.gain).toBeGreaterThan(0);
    // --keep-audio reuses the audio but still publishes MIDI and synth parameters.
    const k = await importScore(cfg(), join(FIX, "basic-satb.musicxml"), {
      audio: true,
      allowOffset: false,
      keepAudio: true,
    });
    const { m: mk } = await load(k.id);
    expect(mk.parts[0]!.audio!.midi).toEqual(midi);
    // Trim from the full mix's latency only (vs the median of all renders): within 0.5 ms.
    expect(Math.abs(mk.audio!.synth!.trimSamples - m.audio!.synth!.trimSamples)).toBeLessThan(22);
    expect(mk.audio!.synth!.gain).toBeCloseTo(m.audio!.synth!.gain, 6);
  });

  it("repeat-volta: unrolled order and verse 2 on the second pass", async (ctx) => {
    if (!hasMscore) ctx.skip();
    const r = await imp("repeat-volta");
    const { m, t, report } = await load(r.id);
    expect(m.measures.map((x) => x.index)).toEqual([0, 1, 2, 3, 0, 1, 4, 5]);
    expect(m.measures.map((x) => x.pass)).toEqual([1, 1, 1, 1, 2, 2, 1, 1]);
    const lyrics = t.parts.melody!.notes.map((n) => n.lyric?.text);
    expect(lyrics).toEqual([
      "one",
      "two",
      "a",
      "first",
      "again",
      "three",
      "four",
      "b",
      "second",
      "end",
    ]);
    expect((report.warnings as string[]).filter((w) => w.includes("never sung"))).toEqual([
      "Lyric verses never sung (more verses than repeat passes) in measures 6",
    ]);
  });

  it("ds-al-coda from MusicXML: MuseScore does not restore jumps, the importer warns", async (ctx) => {
    if (!hasMscore) ctx.skip();
    const r = await imp("ds-al-coda");
    const { report } = await load(r.id);
    expect((report.warnings as string[]).some((w) => w.includes("D.S."))).toBe(true);
  });

  it("tempo-meter: tempo change, meter changes, rehearsal marks, compound beats", async (ctx) => {
    if (!hasMscore) ctx.skip();
    const r = await imp("tempo-meter");
    const { m } = await load(r.id);
    expect(m.tempoMap.map((x) => x.bpm)).toEqual([90, 120]);
    expect(m.measures[1]!.startSeconds).toBeCloseTo((4 * 60) / 90, 2);
    expect(m.measures[1]!.timeSignature).toEqual([3, 4]);
    expect(m.measures.map((x) => x.rehearsalMark)).toEqual(["A", "B", null, null]);
    expect(m.beats.filter((b) => b.occ === 2)).toHaveLength(2); // 6/8 = 2 dotted-quarter beats
    // Markings (dynamics, hairpin, tempo and text) on the timeline.
    const { t: tl } = await load(r.id);
    const marks = Object.values(tl.parts)[0]!.marks!;
    const at = (kind: string, text = "") =>
      marks.find((x) => x.kind === kind && (!text || x.text === text));
    const m2 = (4 * 60) / 90;
    expect(at("dynamic", "p")!.startSeconds).toBeCloseTo(0, 2);
    expect(at("crescendo")!.startSeconds).toBeCloseTo(0, 2);
    expect(at("crescendo")!.endSeconds).toBeCloseTo(m2, 1);
    expect(at("dynamic", "f")!.startSeconds).toBeCloseTo(m2, 2);
    expect(at("text", "Solo")!.startSeconds).toBeCloseTo(m2, 2);
    expect(at("tempo", "rit.")!.startSeconds).toBeCloseTo(m2 + 1.5, 2);
    expect(marks.filter((x) => x.kind === "tempo").map((x) => x.text)).toContain("♩=120");
  });

  it("fermata: MIDI timing reflects MuseScore's fermata stretch and agrees with MPOS", async (ctx) => {
    if (!hasMscore) ctx.skip();
    const r = await imp("fermata");
    const { m, report } = await load(r.id);
    expect(r.status).not.toBe("error");
    expect(report.mposMaxDeltaMs as number).toBeLessThan(2);
    expect(m.measures[2]!.startSeconds - m.measures[1]!.startSeconds).toBeGreaterThan(2.5);
  });

  it("tuplets-grace: triplets timed, grace notes not targets", async (ctx) => {
    if (!hasMscore) ctx.skip();
    const r = await imp("tuplets-grace");
    const { t, report } = await load(r.id);
    const n = t.parts.melody!.notes;
    expect(n.map((x) => x.lyric?.text)).toEqual(["a", "b", "c", "d", "e", "f"]);
    const trip = n.slice(2, 5).map((x) => x.endSeconds - x.startSeconds);
    for (const d of trip) expect(d).toBeCloseTo(((2 / 3) * 60) / 100, 2);
    expect((report.graceNotes as Record<string, number>).melody).toBe(1);
  });

  it("pickup: count and beat numbering of the anacrusis", async (ctx) => {
    if (!hasMscore) ctx.skip();
    const r = await imp("pickup");
    const { m, t } = await load(r.id);
    expect(m.measures[0]!.endSeconds).toBeCloseTo(0.5, 2);
    expect(m.beats.filter((b) => b.occ === 0).map((b) => b.beat)).toEqual([4]);
    expect(t.parts.melody!.notes[1]!.startSeconds).toBeCloseTo(0.5, 2);
  });

  it("divisi: chords and two voices become multi-pitch notes", async (ctx) => {
    if (!hasMscore) ctx.skip();
    const r = await imp("divisi");
    const { m, t, report } = await load(r.id);
    const n = t.parts.bass!.notes;
    expect(n[0]!.pitches).toEqual([43, 55]);
    expect(n[2]!.pitches).toEqual([45, 48]);
    expect(n[4]!.pitches).toEqual([50, 54]);
    expect(m.parts[0]!.hasDivisi).toBe(true);
    expect((report.divisi as Record<string, string>).bass).toBe("1–3");
  });

  it("naming: duplicates numbered, piano voice with lyrics singable, piano not, body percussion as rhythm", async (ctx) => {
    if (!hasMscore) ctx.skip();
    const r = await imp("naming", true);
    const { m } = await load(r.id);
    expect(m.parts.map((p) => [p.label, p.singable])).toEqual([
      ["Soprano 1", true],
      ["Soprano 2", true],
      ["Voix", true],
      ["Piano", false],
      ["Body percussion", true],
    ]);
    const body = m.parts.find((p) => p.id === "body-percussion")!;
    expect(body.rhythm?.lanes.map((l) => l.midi)).toEqual([72]);
    expect(m.parts.filter((p) => p.rhythm).length).toBe(1);
    expect(m.parts.map((p) => p.id)).toEqual([
      "soprano-1",
      "soprano-2",
      "voix",
      "piano",
      "body-percussion",
    ]);
  });

  it("admin settings: a part made singable or not in the app", async (ctx) => {
    if (!hasMscore) ctx.skip();
    // With audio: the index test below needs packages with MIDI files.
    const r = await importScore(cfg(), join(FIX, "naming.musicxml"), {
      audio: true,
      allowOffset: false,
      settings: {
        naming: {
          parts: {
            piano: { singable: true },
            voix: { singable: false },
            "body-percussion": { singable: false },
          },
        },
      },
    });
    const { m, t } = await load(r.id);
    expect(m.parts.map((p) => [p.id, p.singable])).toEqual([
      ["soprano-1", true],
      ["soprano-2", true],
      ["voix", false],
      ["piano", true],
      ["body-percussion", false],
    ]);
    expect(t.parts.piano!.notes.length).toBeGreaterThan(0);
    expect(m.parts.find((p) => p.id === "piano")!.audio).not.toBeNull();
    expect(m.parts.find((p) => p.id === "voix")!.audio).toBeNull();
  });

  it("gliss: glissando flags on both notes", async (ctx) => {
    if (!hasMscore) ctx.skip();
    const r = await imp("gliss");
    const { t } = await load(r.id);
    const n = t.parts.melody!.notes;
    expect(n[0]!.flags).toContain("glissandoOut");
    expect(n[1]!.flags).toContain("glissandoIn");
  });

  it("deterministic and stable note ids (I02-R1, R4)", async (ctx) => {
    if (!hasMscore) ctx.skip();
    const a = await imp("basic-satb");
    const t1 = await readFile(join(out, a.id, "timeline.json"), "utf8");
    await imp("basic-satb");
    const t2 = await readFile(join(out, a.id, "timeline.json"), "utf8");
    expect(t2).toBe(t1);
  });

  it("index.json lists the packages", async (ctx) => {
    if (!hasMscore) ctx.skip();
    const idx = await rebuildIndex(cfg());
    expect(idx.songs.length).toBeGreaterThan(3);
    // Sound font with the presets the published MIDI files use, far smaller than the source.
    expect(idx.soundfont?.path).toMatch(/^soundfont\/[0-9a-f]{16}\.sf2$/);
    expect(existsSync(join(out, idx.soundfont!.path))).toBe(true);
    expect(idx.soundfont!.bytes).toBeLessThan(40e6);
  });
});

describe("reference arrangements (local only, I02-A2/A3)", () => {
  const refs = {
    A: env("POPPITCH_REF_A", ""),
    B: env("POPPITCH_REF_B", ""),
    C: env("POPPITCH_REF_C", ""),
  };
  const path = (f: string) => join(config().tracksDir, f);

  it("Ref A: parts, note counts, divisi, occurrences", async (ctx) => {
    if (!hasMscore || !refs.A || !existsSync(path(refs.A))) ctx.skip();
    const r = await importScore(cfg(), path(refs.A), { audio: false, allowOffset: false });
    const { m, t, report } = await load(r.id);
    expect(m.parts.filter((p) => p.singable)).toHaveLength(4);
    expect(Object.values(t.parts).map((p) => p.notes.length)).toEqual([375, 354, 378, 261]);
    expect(Object.values(report.divisi as Record<string, string>)).toEqual(["1–10, 47–54, 59–62"]);
    expect(m.measures).toHaveLength(62);
    expect(m.measures[1]!.startSeconds).toBeCloseTo(2.892, 2);
    expect(
      Object.values(report.unmatchedNotated as Record<string, number>).every((v) => v === 0),
    ).toBe(true);
  });

  it("Ref B and Ref C: measure order", async (ctx) => {
    if (!hasMscore || !refs.B || !refs.C || !existsSync(path(refs.B))) ctx.skip();
    const b = await importScore(cfg(), path(refs.B), { audio: false, allowOffset: false });
    const c = await importScore(cfg(), path(refs.C), { audio: false, allowOffset: false });
    const range = (a: number, z: number) => Array.from({ length: z - a + 1 }, (_, i) => a + i);
    expect((await load(b.id)).m.measures.map((x) => x.index)).toEqual([
      ...range(0, 21),
      ...range(4, 20),
      22,
      23,
    ]);
    expect((await load(c.id)).m.measures.map((x) => x.index)).toEqual([
      ...range(0, 26),
      ...range(2, 15),
      27,
      28,
    ]);
  });
});
