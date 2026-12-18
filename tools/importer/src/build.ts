/** Builds manifest measures/parts and the timeline from MusicXML + MIDI + MPOS (specs/increments/I02). */
import type {
  Beat,
  Lyric,
  Mark,
  MeasureOccurrence,
  Note,
  NoteFlag,
  Overrides,
  Part,
  Phrase,
} from "@poppitch/schema";
import { TempoMap, type MidiFile, type MidiNote } from "./midi";
import type { MposEvent } from "./mpos";
import type { XmlEvent, XmlPart, XmlScore } from "./musicxml";

export interface PartDecision {
  order: number;
  sourceName: string;
  label: string;
  id: string;
  singable: boolean;
  /** Vocal or body percussion practised for its rhythm. */
  rhythm: boolean;
  reason: string;
  midiTracks: number[];
}

export interface BuildReport {
  status: "ok" | "warning" | "error";
  titleSource: "override" | "score" | "file";
  warnings: string[];
  errors: string[];
  parts: PartDecision[];
  divisi: Record<string, string>;
  unmatchedNotated: Record<string, number>;
  unmatchedMidi: Record<string, number>;
  graceNotes: Record<string, number>;
  mposMaxDeltaMs: number;
  occurrences: number;
  measureOrder: number[];
}

export interface BuildResult {
  id: string;
  title: string;
  key: { fifths: number; mode: string } | null;
  tempoMap: { seconds: number; bpm: number }[];
  measures: MeasureOccurrence[];
  beats: Beat[];
  parts: Omit<Part, "audio">[];
  timeline: Record<string, { notes: Note[]; phrases: Phrase[]; marks: Mark[] }>;
  lastNoteEndSeconds: number;
  partDecisions: PartDecision[];
  report: BuildReport;
}

const SINGABLE_FLAGS: ReadonlySet<string> = new Set([
  "glissandoIn",
  "glissandoOut",
  "fermata",
  "staccato",
  "breathAfter",
]);

export function slugify(s: string): string {
  const slug = s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "song";
}

export function cleanFileTitle(base: string): string {
  return base
    .replace(/\.(mscz|mscx|mxl|musicxml|xml)$/i, "")
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function compressRanges(nums: string[]): string {
  const out: string[] = [];
  let start: string | null = null;
  let prev: number | null = null;
  let prevS = "";
  for (const s of nums) {
    const n = Number(s);
    if (start !== null && prev !== null && Number.isFinite(n) && n === prev + 1) {
      prev = n;
      prevS = s;
      continue;
    }
    if (start !== null) out.push(start === prevS ? start : `${start}–${prevS}`);
    start = s;
    prev = Number.isFinite(n) ? n : null;
    prevS = s;
  }
  if (start !== null) out.push(start === prevS ? start : `${start}–${prevS}`);
  return out.join(", ");
}

/**
 * Percussion made by voices or bodies (practised for its rhythm), from the part's name. In a
 * choir score a part called "Percussion" is sung or clapped too; drum kits ("Drumset",
 * "Batterie") stay accompaniment unless an admin makes them a rhythm part.
 */
const VOCAL_PERCUSSION =
  /\b(vp|vocal|voice|voix|vocale|beat ?box\w*|body|corpo\w*|percu\w*|mouth|bouche|clap\w*|claquements?|mains|hands?|snaps?|stomps?)\b/i;

function classify(p: XmlPart): { singable: boolean; reason: string } {
  const hasPitched = p.measures.some((m) => m.events.some((e) => e.pitches.length && !e.unpitched));
  if (p.hasUnpitched || p.midiChannel === 10 || p.instrumentSound.startsWith("drum")) {
    const hits = p.measures.some((m) => m.events.some((e) => e.unpitched && e.pitches.length));
    if (hits && VOCAL_PERCUSSION.test(p.name))
      return { singable: true, reason: "vocal percussion" };
    return { singable: false, reason: "percussion" };
  }
  if (!hasPitched) return { singable: false, reason: "no pitched notes" };
  const hasLyrics = p.measures.some((m) => m.events.some((e) => e.lyrics.length > 0));
  const voiceSound = p.instrumentSound.startsWith("voice");
  if (p.staves > 1 && !voiceSound)
    return { singable: false, reason: `instrument with ${p.staves} staves` };
  if (hasLyrics) return { singable: true, reason: voiceSound ? "voice with lyrics" : "has lyrics" };
  if (voiceSound) return { singable: true, reason: "voice instrument" };
  return {
    singable: false,
    reason: `instrument (${p.instrumentSound || "unknown"}) without lyrics`,
  };
}

/** The lanes of a rhythm part: each staff position used, named after its sounds. */
function lanesOf(events: readonly XmlEvent[]): { midi: number; label: string }[] {
  const names = new Map<number, Map<string, number>>();
  for (const e of events)
    e.pitches.forEach((p, i) => {
      const m = names.get(p) ?? new Map<string, number>();
      const n = e.sounds[i] ?? e.sounds[0] ?? "";
      if (n) m.set(n, (m.get(n) ?? 0) + 1);
      names.set(p, m);
    });
  return [...names.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([midi, m]) => ({
      midi,
      label: [...m.entries()]
        .sort((a, b) => b[1] - a[1])
        .map((x) => x[0])
        .join(" / "),
    }));
}

export function build(
  xml: XmlScore,
  midi: MidiFile,
  mpos: { measureCount: number; events: MposEvent[] },
  fileBase: string,
  overrides: Overrides | null,
  /** What the admins chose in the app, by part id (song settings on the server). */
  adminParts?: Record<string, { singable?: boolean }>,
): BuildResult {
  const warnings: string[] = [];
  const errors: string[] = [];
  const tempo = new TempoMap(midi.tempos, midi.division);
  const div = midi.division;
  const nMeasures = Math.max(...xml.parts.map((p) => p.measures.length));
  if (mpos.measureCount && mpos.measureCount !== nMeasures) {
    warnings.push(`MPOS lists ${mpos.measureCount} measures, MusicXML has ${nMeasures}`);
  }

  // --- Measure lengths and occurrences ---
  const lengthQ: number[] = [];
  const timeSigs: [number, number][] = [];
  const numbers: string[] = [];
  const rehearsal: (string | null)[] = [];
  for (let m = 0; m < nMeasures; m++) {
    let len = 0;
    let ts: [number, number] = [4, 4];
    let num = String(m + 1);
    let reh: string | null = null;
    xml.parts.forEach((p, pi) => {
      const mm = p.measures[m];
      if (!mm) return;
      len = Math.max(len, mm.lengthQ);
      if (pi === 0) {
        ts = mm.timeSig;
        num = mm.number;
      }
      reh = reh ?? mm.rehearsal;
    });
    if (len <= 0) len = (ts[0] * 4) / ts[1];
    lengthQ.push(len);
    timeSigs.push(ts);
    numbers.push(num);
    rehearsal.push(reh);
  }
  const order = mpos.events.length
    ? mpos.events.map((e) => e.measureIndex)
    : Array.from({ length: nMeasures }, (_, i) => i);
  if (!mpos.events.length) warnings.push("No MPOS events: assuming no repeats");
  const occStartTick: number[] = [];
  const passOf: number[] = [];
  const passCount = new Map<number, number>();
  let tick = 0;
  let mposMaxDelta = 0;
  order.forEach((mi, k) => {
    occStartTick.push(tick);
    const pc = (passCount.get(mi) ?? 0) + 1;
    passCount.set(mi, pc);
    passOf.push(pc);
    const ev = mpos.events[k];
    if (ev) mposMaxDelta = Math.max(mposMaxDelta, Math.abs(tempo.seconds(tick) * 1000 - ev.ms));
    tick += (lengthQ[mi] ?? 4) * div;
  });
  const endTick = tick;
  if (mposMaxDelta > 2) {
    errors.push(
      `Measure times from MPOS and MIDI disagree by up to ${mposMaxDelta.toFixed(1)} ms (I02-R2)`,
    );
  }

  const measures: MeasureOccurrence[] = order.map((mi, k) => ({
    occ: k,
    index: mi,
    number: numbers[mi] ?? String(mi + 1),
    pass: passOf[k]!,
    startSeconds: tempo.seconds(occStartTick[k]!),
    endSeconds: tempo.seconds(k + 1 < order.length ? occStartTick[k + 1]! : endTick),
    timeSignature: timeSigs[mi] ?? [4, 4],
    rehearsalMark: passOf[k] === 1 ? (rehearsal[mi] ?? null) : null,
  }));

  // --- Beats ---
  const beats: Beat[] = [];
  order.forEach((mi, k) => {
    const [num, den] = timeSigs[mi] ?? [4, 4];
    const compound = den === 8 && num % 3 === 0 && num > 3;
    const beatQ = compound ? 1.5 : 4 / den;
    const nominal = compound ? num / 3 : num;
    const n = Math.max(1, Math.round((lengthQ[mi] ?? nominal * beatQ) / beatQ));
    const first = n < nominal && k === 0 ? nominal - n + 1 : 1;
    for (let b = 0; b < n; b++) {
      const beatNo = first + b;
      beats.push({
        seconds: tempo.seconds(occStartTick[k]! + b * beatQ * div),
        occ: k,
        beat: beatNo,
        downbeat: beatNo === 1,
      });
    }
  });

  // --- Track mapping ---
  const trackOffset = midi.tracks[0] && midi.tracks[0].notes.length === 0 ? 1 : 0;
  const expectedTracks = trackOffset + xml.parts.reduce((s, p) => s + p.staves, 0);
  if (midi.tracks.length !== expectedTracks) {
    warnings.push(
      `MIDI has ${midi.tracks.length} tracks, expected ${expectedTracks}; mapping by order`,
    );
  }

  // --- Parts ---
  const decisions: PartDecision[] = [];
  let nextTrack = trackOffset;
  const nameCount = new Map<string, number>();
  for (const p of xml.parts) nameCount.set(p.name, (nameCount.get(p.name) ?? 0) + 1);
  const nameSeen = new Map<string, number>();
  const usedIds = new Set<string>();
  xml.parts.forEach((p, order) => {
    const tracks = Array.from({ length: p.staves }, (_, s) => nextTrack + s).filter(
      (t) => t < midi.tracks.length,
    );
    nextTrack += p.staves;
    const c = classify(p);
    let label = p.name || `Part ${order + 1}`;
    if ((nameCount.get(p.name) ?? 0) > 1) {
      const k = (nameSeen.get(p.name) ?? 0) + 1;
      nameSeen.set(p.name, k);
      label = `${label} ${k}`;
      if (k === 1) warnings.push(`Duplicate part name "${p.name}": numbered in staff order`);
    }
    const ov = overrides?.parts?.[String(order)];
    if (ov?.label) label = ov.label;
    let id = slugify(label);
    while (usedIds.has(id)) id = `${id}-${order}`;
    usedIds.add(id);
    // An admin can make any part with notes singable (or not); percussion becomes a rhythm part.
    const percussion = c.reason === "percussion" || c.reason === "vocal percussion";
    const hasNotes =
      c.reason !== "no pitched notes" &&
      (!percussion ||
        p.measures.some((m) => m.events.some((e) => e.unpitched && e.pitches.length)));
    const admin = hasNotes ? adminParts?.[id]?.singable : undefined;
    const singable = (ov?.singable ?? admin ?? c.singable) && hasNotes;
    decisions.push({
      order,
      sourceName: p.name,
      label,
      id,
      singable,
      rhythm: singable && percussion,
      reason:
        ov?.singable !== undefined ? "override" : admin !== undefined ? "admin setting" : c.reason,
      midiTracks: tracks,
    });
  });

  // --- Notes per singable part ---
  const timeline: BuildResult["timeline"] = {};
  const parts: Omit<Part, "audio">[] = [];
  const divisi: Record<string, string> = {};
  const unmatchedNotated: Record<string, number> = {};
  const unmatchedMidi: Record<string, number> = {};
  const graceNotes: Record<string, number> = {};
  let lastNoteEnd = 0;
  const verseWarnings = new Set<string>();

  /** Directions of a part on the unrolled timeline; hairpins paired with their stop. */
  const marksCache = new Map<XmlPart, Mark[]>();
  const marksOf = (xp: XmlPart): Mark[] => {
    const hit = marksCache.get(xp);
    if (hit) return hit;
    const out: Mark[] = [];
    const open = new Map<string, Mark>();
    let lastTempo = "";
    order.forEach((mi, k) => {
      const mm = xp.measures[mi];
      if (!mm) return;
      for (const dir of mm.directions) {
        const at = tempo.seconds(occStartTick[k]! + Math.max(0, dir.onsetQ) * div);
        if (dir.kind === "wedgeStop") {
          const m = open.get(dir.number);
          if (m) m.endSeconds = Math.max(m.startSeconds, at);
          open.delete(dir.number);
          continue;
        }
        if (dir.kind === "crescendo" || dir.kind === "diminuendo") {
          const m: Mark = { kind: dir.kind, startSeconds: at, endSeconds: null, text: "" };
          open.set(dir.number, m);
          out.push(m);
          continue;
        }
        // A repeated pass shows the same tempo text again only if it differs.
        if (dir.kind === "tempo") {
          if (dir.text === lastTempo && passOf[k]! > 1) continue;
          lastTempo = dir.text;
        }
        out.push({ kind: dir.kind, startSeconds: at, endSeconds: null, text: dir.text });
      }
    });
    // Unterminated hairpins end at the next mark of the part or after one measure.
    for (const m of out) {
      if ((m.kind === "crescendo" || m.kind === "diminuendo") && m.endSeconds === null) {
        const next = out.find((x) => x.startSeconds > m.startSeconds && x.kind === "dynamic");
        m.endSeconds = next?.startSeconds ?? m.startSeconds + 2;
      }
    }
    // Same dynamic stated twice in a row (one per staff/voice) shows once.
    const dedup = out.filter(
      (m, i) =>
        !out
          .slice(0, i)
          .some(
            (x) =>
              x.kind === m.kind &&
              x.text === m.text &&
              Math.abs(x.startSeconds - m.startSeconds) < 0.05,
          ),
    );
    dedup.sort((a, b) => a.startSeconds - b.startSeconds);
    marksCache.set(xp, dedup);
    return dedup;
  };

  for (const d of decisions) {
    const xp = xml.parts[d.order]!;
    if (!d.singable) {
      parts.push({
        id: d.id,
        label: d.label,
        sourceName: d.sourceName,
        order: d.order,
        singable: false,
        range: null,
        hasLyrics: false,
        hasDivisi: false,
      });
      continue;
    }
    interface Item {
      occ: number;
      ev: XmlEvent;
      tick: number;
      endTick: number;
      pitches: number[];
      tieStart: number[];
    }
    const items: Item[] = [];
    let graces = 0;
    order.forEach((mi, k) => {
      const mm = xp.measures[mi];
      if (!mm) return;
      const evs = mm.events
        .filter((e) => {
          if (e.grace) {
            graces++;
            return false;
          }
          return e.pitches.length > 0 && e.unpitched === d.rhythm;
        })
        .sort((a, b) => a.onsetQ - b.onsetQ || a.staff - b.staff || a.voice.localeCompare(b.voice));
      // Merge simultaneous events of different voices on the same staff into one note (divisi in voices).
      const merged: XmlEvent[] = [];
      for (const e of evs) {
        const last = merged[merged.length - 1];
        if (
          last &&
          Math.abs(last.onsetQ - e.onsetQ) < 1e-6 &&
          Math.abs(last.durQ - e.durQ) < 1e-6
        ) {
          e.pitches.forEach((p, i) => {
            if (last.pitches.includes(p)) return;
            last.pitches.push(p);
            if (e.unpitched) last.sounds.push(e.sounds[i] ?? "");
          });
          last.tieStart = [...last.tieStart, ...e.tieStart];
          last.tieStop = [...last.tieStop, ...e.tieStop];
          if (!last.lyrics.length) last.lyrics = e.lyrics;
          continue;
        }
        merged.push({
          ...e,
          pitches: [...e.pitches],
          sounds: [...e.sounds],
          tieStart: [...e.tieStart],
          tieStop: [...e.tieStop],
        });
      }
      for (const e of merged) {
        const t = occStartTick[k]! + e.onsetQ * div;
        const item: Item = {
          occ: k,
          ev: e,
          tick: t,
          endTick: t + e.durQ * div,
          pitches: [...e.pitches].sort((a, b) => a - b),
          tieStart: e.tieStart,
        };
        // Tie continuation: extend the previous item instead of creating a note.
        const prev = items[items.length - 1];
        if (
          prev &&
          e.tieStop.length > 0 &&
          e.pitches.every((p) => e.tieStop.includes(p) && prev.tieStart.includes(p)) &&
          Math.abs(prev.endTick - t) < div / 8
        ) {
          prev.endTick = item.endTick;
          prev.tieStart = e.tieStart;
          for (const f of e.flags) prev.ev.flags.add(f);
          continue;
        }
        items.push(item);
      }
    });
    graceNotes[d.id] = graces;

    // MIDI notes of this part's tracks, grouped by tick.
    const mnotes: MidiNote[] = d.midiTracks
      .flatMap((t) => midi.tracks[t]?.notes ?? [])
      .sort((a, b) => a.tick - b.tick || a.pitch - b.pitch);
    const used = new Uint8Array(mnotes.length);
    const tol = div / 3;
    let lo = 0;
    let unmatched = 0;
    const notes: Note[] = [];
    const perOccIndex = new Map<number, number>();
    for (const it of items) {
      while (lo < mnotes.length && mnotes[lo]!.tick < it.tick - tol) lo++;
      let startTick: number | null = null;
      for (const p of it.pitches) {
        let best = -1;
        for (let j = lo; j < mnotes.length && mnotes[j]!.tick <= it.tick + tol; j++) {
          // A drum set's MIDI keys differ from the staff positions: match on time only.
          if (used[j] || (!d.rhythm && mnotes[j]!.pitch !== p)) continue;
          if (
            best < 0 ||
            Math.abs(mnotes[j]!.tick - it.tick) < Math.abs(mnotes[best]!.tick - it.tick)
          )
            best = j;
        }
        if (best >= 0) {
          used[best] = 1;
          if (startTick === null) startTick = mnotes[best]!.tick;
        }
      }
      if (startTick === null) {
        unmatched++;
        startTick = it.tick;
      }
      const endTickPlayed = startTick + (it.endTick - it.tick);
      const mm = xp.measures[order[it.occ]!]!;
      const pass = passOf[it.occ]!;
      let lyric: Lyric | null = null;
      if (it.ev.lyrics.length) {
        // Blank lines (a stray "\n" on another verse) are ignored, so a note with
        // only verse 2 written still sings it on its single pass.
        const written = it.ev.lyrics.filter((x) => x.text.trim() !== "");
        const lyrics = written.length ? written : it.ev.lyrics;
        const l =
          lyrics.find((x) => x.number === pass) ?? lyrics.find((x) => x.number === 1) ?? lyrics[0]!;
        lyric = { text: l.text, syllabic: l.syllabic, verse: l.number, melisma: l.extend };
        // A verse is lost only when the note has several and the repeats never reach one.
        const passes = passCount.get(order[it.occ]!) ?? 1;
        if (written.length > 1 && written.some((x) => x.number > passes))
          verseWarnings.add(mm.number);
      }
      const k = perOccIndex.get(it.occ) ?? 0;
      perOccIndex.set(it.occ, k + 1);
      const ts = timeSigs[order[it.occ]!] ?? [4, 4];
      const flags = [...it.ev.flags].filter((f): f is NoteFlag => SINGABLE_FLAGS.has(f));
      const note: Note = {
        id: `${d.id}-o${it.occ}-${k}`,
        startSeconds: tempo.seconds(startTick),
        endSeconds: tempo.seconds(endTickPlayed),
        pitches: it.pitches,
        occ: it.occ,
        measureNumber: mm.number,
        beatPosition: 1 + it.ev.onsetQ / (4 / ts[1]),
        tiedFromPrevious: false,
        lyric,
        flags,
      };
      notes.push(note);
      lastNoteEnd = Math.max(lastNoteEnd, note.endSeconds);
    }
    unmatchedNotated[d.id] = unmatched;
    unmatchedMidi[d.id] = used.length - used.reduce((s, v) => s + v, 0);
    if (items.length && unmatched / items.length > 0.02) {
      errors.push(
        `${d.label}: ${unmatched}/${items.length} notated notes not found in MIDI (I02-R3)`,
      );
    } else if (unmatched > 0) {
      warnings.push(`${d.label}: ${unmatched} notated notes not found in MIDI`);
    }

    // Phrases
    const phrases: Phrase[] = [];
    let cur: Note[] = [];
    const flush = () => {
      if (!cur.length) return;
      phrases.push({
        id: `${d.id}-p${phrases.length}`,
        startSeconds: cur[0]!.startSeconds,
        endSeconds: cur[cur.length - 1]!.endSeconds,
        noteIds: cur.map((n) => n.id),
      });
      cur = [];
    };
    notes.forEach((n, i) => {
      const prev = notes[i - 1];
      if (prev) {
        const ts = timeSigs[order[n.occ]!] ?? [4, 4];
        const beatSec = (60 / tempo.bpmAt(tempo.tick(n.startSeconds))) * (4 / ts[1]);
        const gap = n.startSeconds - prev.endSeconds;
        const newSection = n.occ !== prev.occ && measures[n.occ]!.rehearsalMark !== null;
        if (gap >= beatSec * 0.99 || prev.flags.includes("breathAfter") || newSection) flush();
      }
      cur.push(n);
    });
    flush();

    const all = notes.flatMap((n) => n.pitches);
    const divisiMeasures = [
      ...new Set(notes.filter((n) => n.pitches.length > 1).map((n) => n.measureNumber)),
    ];
    if (divisiMeasures.length) divisi[d.id] = compressRanges(divisiMeasures);
    // Dynamics are often written on one staff only: fall back to the first part that has
    // some. Tempo markings usually sit on the top staff only: every part gets all of them.
    const isDyn = (x: Mark) => x.kind !== "tempo";
    const own = marksOf(xp).filter(isDyn);
    const dyn = own.some((x) => x.kind !== "text")
      ? own
      : [
          ...own,
          ...(xml.parts
            .map((p) => marksOf(p).filter((x) => x.kind !== "tempo" && x.kind !== "text"))
            .find((ms) => ms.length) ?? []),
        ];
    const tempoMarks: Mark[] = [];
    for (const p of xml.parts)
      for (const x of marksOf(p))
        if (
          x.kind === "tempo" &&
          !tempoMarks.some(
            (y) => y.text === x.text && Math.abs(y.startSeconds - x.startSeconds) < 0.05,
          )
        )
          tempoMarks.push(x);
    const marks = [...dyn, ...tempoMarks].sort((a, b) => a.startSeconds - b.startSeconds);
    timeline[d.id] = { notes, phrases, marks };
    parts.push({
      id: d.id,
      label: d.label,
      sourceName: d.sourceName,
      order: d.order,
      singable: true,
      range: all.length ? { minMidi: Math.min(...all), maxMidi: Math.max(...all) } : null,
      hasLyrics: notes.some((n) => n.lyric !== null),
      hasDivisi: divisiMeasures.length > 0,
      ...(d.rhythm ? { rhythm: { lanes: lanesOf(items.map((x) => x.ev)) } } : {}),
    });
  }
  if (verseWarnings.size) {
    warnings.push(
      `Lyric verses never sung (more verses than repeat passes) in measures ${compressRanges([...verseWarnings])}`,
    );
  }
  if (!decisions.some((d) => d.singable)) errors.push("No singable part found");

  let titleSource: BuildReport["titleSource"] = "file";
  let title = cleanFileTitle(fileBase);
  if (overrides?.title) {
    title = overrides.title;
    titleSource = "override";
  } else if (xml.title) {
    title = xml.title;
    titleSource = "score";
  }
  const id = overrides?.id ?? slugify(title);

  return {
    id,
    title,
    key: xml.key,
    tempoMap: tempo.segments().filter((s) => s.seconds <= tempo.seconds(endTick)),
    measures,
    beats,
    parts,
    timeline,
    lastNoteEndSeconds: lastNoteEnd,
    partDecisions: decisions,
    report: {
      status: errors.length ? "error" : warnings.length ? "warning" : "ok",
      titleSource,
      warnings,
      errors,
      parts: decisions,
      divisi,
      unmatchedNotated,
      unmatchedMidi,
      graceNotes,
      mposMaxDeltaMs: Math.round(mposMaxDelta * 100) / 100,
      occurrences: order.length,
      measureOrder: order,
    },
  };
}
