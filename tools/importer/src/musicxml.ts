/** MusicXML (partwise, as exported by MuseScore 4) → notated structure per part and measure. */
import { XMLParser } from "fast-xml-parser";

export interface XmlLyric {
  number: number;
  text: string;
  syllabic: "single" | "begin" | "middle" | "end";
  extend: boolean;
}

export interface XmlEvent {
  /** Onset from the start of the measure, in quarter notes. */
  onsetQ: number;
  durQ: number;
  pitches: number[];
  tieStart: number[];
  tieStop: number[];
  grace: boolean;
  unpitched: boolean;
  staff: number;
  voice: string;
  lyrics: XmlLyric[];
  flags: Set<string>;
}

export interface XmlMeasure {
  index: number;
  number: string;
  implicit: boolean;
  /** Actual content length in quarter notes (max position reached). */
  lengthQ: number;
  timeSig: [number, number];
  rehearsal: string | null;
  events: XmlEvent[];
}

export interface XmlPart {
  id: string;
  name: string;
  instrumentSound: string;
  midiChannel: number | null;
  midiProgram: number | null;
  staves: number;
  measures: XmlMeasure[];
  hasUnpitched: boolean;
}

export interface XmlScore {
  title: string | null;
  key: { fifths: number; mode: string } | null;
  parts: XmlPart[];
}

type Node = Record<string, unknown>;

const STEPS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function tagOf(n: Node): string {
  return Object.keys(n).find((k) => k !== ":@") ?? "";
}
function kids(n: Node): Node[] {
  const v = n[tagOf(n)];
  return Array.isArray(v) ? (v as Node[]) : [];
}
function attrs(n: Node): Record<string, string> {
  return (n[":@"] as Record<string, string> | undefined) ?? {};
}
function childrenNamed(n: Node, name: string): Node[] {
  return kids(n).filter((c) => tagOf(c) === name);
}
function child(n: Node, name: string): Node | undefined {
  return kids(n).find((c) => tagOf(c) === name);
}
function textOf(n: Node | undefined): string {
  if (!n) return "";
  let s = "";
  for (const c of kids(n)) {
    if ("#text" in c) s += String(c["#text"]);
  }
  return s;
}
function childText(n: Node, name: string): string {
  return textOf(child(n, name));
}
function hasChild(n: Node, name: string): boolean {
  return child(n, name) !== undefined;
}
function find(n: Node, path: string[]): Node[] {
  let cur = [n];
  for (const p of path) cur = cur.flatMap((c) => childrenNamed(c, p));
  return cur;
}

export function parseMusicXml(xml: string): XmlScore {
  const parser = new XMLParser({
    preserveOrder: true,
    ignoreAttributes: false,
    attributeNamePrefix: "",
    parseTagValue: false,
    trimValues: true,
  });
  const doc = parser.parse(xml) as Node[];
  const root = doc.find((n) => tagOf(n) === "score-partwise");
  if (!root) throw new Error("Only partwise MusicXML is supported");

  const titleCandidates = [
    childText(child(root, "work") ?? {}, "work-title"),
    childText(root, "movement-title"),
  ].map((s) => s.trim());
  const title =
    titleCandidates.find(
      (t) => t && !/^(untitled|partition sans titre|sans titre|titre)$|^untitled/i.test(t),
    ) ?? null;

  const partInfo = new Map<string, Omit<XmlPart, "measures" | "staves" | "hasUnpitched">>();
  for (const sp of find(root, ["part-list", "score-part"])) {
    const id = attrs(sp).id ?? "";
    const si = child(sp, "score-instrument");
    const mi = child(sp, "midi-instrument");
    partInfo.set(id, {
      id,
      name: childText(sp, "part-name").trim(),
      instrumentSound: si ? childText(si, "instrument-sound") : "",
      midiChannel:
        mi && childText(mi, "midi-channel") ? Number(childText(mi, "midi-channel")) : null,
      midiProgram:
        mi && childText(mi, "midi-program") ? Number(childText(mi, "midi-program")) : null,
    });
  }

  let key: XmlScore["key"] = null;
  const parts: XmlPart[] = [];
  for (const p of childrenNamed(root, "part")) {
    const id = attrs(p).id ?? "";
    const info = partInfo.get(id) ?? {
      id,
      name: id,
      instrumentSound: "",
      midiChannel: null,
      midiProgram: null,
    };
    let divisions = 1;
    let timeSig: [number, number] = [4, 4];
    let staves = 1;
    let hasUnpitched = false;
    const measures: XmlMeasure[] = [];
    childrenNamed(p, "measure").forEach((m, index) => {
      const a = attrs(m);
      let pos = 0;
      let maxPos = 0;
      let lastOnset = 0;
      let rehearsal: string | null = null;
      const events: XmlEvent[] = [];
      let lastEvent: XmlEvent | null = null;
      for (const el of kids(m)) {
        const tag = tagOf(el);
        if (tag === "attributes") {
          const d = childText(el, "divisions");
          if (d) divisions = Number(d);
          const t = child(el, "time");
          if (t)
            timeSig = [Number(childText(t, "beats")) || 4, Number(childText(t, "beat-type")) || 4];
          const st = childText(el, "staves");
          if (st) staves = Number(st);
          const k = child(el, "key");
          if (k && !key)
            key = {
              fifths: Number(childText(k, "fifths")) || 0,
              mode: childText(k, "mode") || "major",
            };
        } else if (tag === "backup") {
          pos -= Number(childText(el, "duration")) || 0;
        } else if (tag === "forward") {
          pos += Number(childText(el, "duration")) || 0;
          maxPos = Math.max(maxPos, pos);
        } else if (tag === "direction") {
          const r = find(el, ["direction-type", "rehearsal"]);
          if (r.length && !rehearsal) rehearsal = textOf(r[0]).trim() || null;
        } else if (tag === "note") {
          const isChord = hasChild(el, "chord");
          const grace = hasChild(el, "grace");
          const dur = grace ? 0 : Number(childText(el, "duration")) || 0;
          const onset = isChord ? lastOnset : pos;
          if (!isChord) {
            lastOnset = pos;
            pos += dur;
            maxPos = Math.max(maxPos, pos);
          }
          if (hasChild(el, "rest")) {
            lastEvent = null;
            continue;
          }
          const unpitched = hasChild(el, "unpitched");
          if (unpitched) hasUnpitched = true;
          let midi = -1;
          const pitch = child(el, "pitch");
          if (pitch) {
            const step = STEPS[childText(pitch, "step")] ?? 0;
            const alter = Number(childText(pitch, "alter")) || 0;
            const octave = Number(childText(pitch, "octave")) || 4;
            midi = (octave + 1) * 12 + step + Math.round(alter);
          }
          const ties = childrenNamed(el, "tie").map((t) => attrs(t).type);
          const notations = childrenNamed(el, "notations");
          const flags = new Set<string>();
          for (const nt of notations) {
            for (const g of [...childrenNamed(nt, "glissando"), ...childrenNamed(nt, "slide")]) {
              flags.add(attrs(g).type === "stop" ? "glissandoIn" : "glissandoOut");
            }
            if (hasChild(nt, "fermata")) flags.add("fermata");
            for (const art of childrenNamed(nt, "articulations")) {
              if (hasChild(art, "staccato") || hasChild(art, "staccatissimo"))
                flags.add("staccato");
              if (hasChild(art, "breath-mark")) flags.add("breathAfter");
            }
            for (const t of childrenNamed(nt, "tied")) {
              if (attrs(t).type === "start") ties.push("start");
              if (attrs(t).type === "stop") ties.push("stop");
            }
          }
          const lyrics: XmlLyric[] = childrenNamed(el, "lyric").map((l) => {
            const num = Number((attrs(l).number ?? "1").replace(/\D/g, "")) || 1;
            const syl = childText(l, "syllabic") as XmlLyric["syllabic"];
            return {
              number: num,
              text: childrenNamed(l, "text").map(textOf).join(""),
              syllabic: syl === "begin" || syl === "middle" || syl === "end" ? syl : "single",
              extend: hasChild(l, "extend"),
            };
          });
          const staff = Number(childText(el, "staff")) || 1;
          const voice = childText(el, "voice") || "1";
          if (isChord && lastEvent && !grace) {
            if (midi >= 0) lastEvent.pitches.push(midi);
            if (ties.includes("start") && midi >= 0) lastEvent.tieStart.push(midi);
            if (ties.includes("stop") && midi >= 0) lastEvent.tieStop.push(midi);
            for (const f of flags) lastEvent.flags.add(f);
            if (!lastEvent.lyrics.length) lastEvent.lyrics = lyrics;
            continue;
          }
          const ev: XmlEvent = {
            onsetQ: onset / divisions,
            durQ: dur / divisions,
            pitches: midi >= 0 ? [midi] : [],
            tieStart: ties.includes("start") && midi >= 0 ? [midi] : [],
            tieStop: ties.includes("stop") && midi >= 0 ? [midi] : [],
            grace,
            unpitched,
            staff,
            voice,
            lyrics,
            flags,
          };
          events.push(ev);
          lastEvent = grace ? null : ev;
        }
      }
      measures.push({
        index,
        number: a.number ?? String(index + 1),
        implicit: a.implicit === "yes",
        lengthQ: maxPos / divisions,
        timeSig,
        rehearsal,
        events,
      });
    });
    parts.push({ ...info, staves, measures, hasUnpitched });
  }
  return { title, key, parts };
}
