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
  /** Unpitched notes: the names of the sounds (MuseScore drum set entries, e.g. "Kick"). */
  sounds: string[];
  staff: number;
  voice: string;
  lyrics: XmlLyric[];
  flags: Set<string>;
}

/** A performance direction: dynamic (mf), hairpin start/stop, tempo or other text. */
export interface XmlDirection {
  onsetQ: number;
  kind: "dynamic" | "crescendo" | "diminuendo" | "wedgeStop" | "tempo" | "text";
  text: string;
  /** Hairpin number, to pair start and stop when several overlap. */
  number: string;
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
  directions: XmlDirection[];
}

export interface XmlPart {
  id: string;
  name: string;
  instrumentSound: string;
  midiChannel: number | null;
  midiProgram: number | null;
  /** score-instrument id → instrument name (the sounds of a drum set). */
  instruments: Record<string, string>;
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

function parseDirection(el: Node, onsetQ: number): XmlDirection[] {
  const out: XmlDirection[] = [];
  const sound = child(el, "sound");
  const soundTempo = sound ? attrs(sound).tempo : undefined;
  let tempoText = "";
  for (const dt of childrenNamed(el, "direction-type")) {
    for (const c of kids(dt)) {
      const tag = tagOf(c);
      if (tag === "dynamics") {
        for (const d of kids(c)) {
          const name = tagOf(d);
          const text = name === "other-dynamics" ? textOf(d).trim() : name;
          if (text) out.push({ onsetQ, kind: "dynamic", text, number: "1" });
        }
      } else if (tag === "wedge") {
        const a = attrs(c);
        const kind =
          a.type === "crescendo"
            ? "crescendo"
            : a.type === "diminuendo"
              ? "diminuendo"
              : "wedgeStop";
        if (a.type === "continue") continue;
        out.push({ onsetQ, kind, text: "", number: a.number ?? "1" });
      } else if (tag === "metronome") {
        const unit = childText(c, "beat-unit");
        const pm = childText(c, "per-minute");
        const sym = unit === "half" ? "𝅗𝅥" : unit === "eighth" ? "♪" : "♩";
        if (pm)
          tempoText += `${tempoText ? " " : ""}${sym}${hasChild(c, "beat-unit-dot") ? "." : ""}=${pm}`;
      } else if (tag === "words") {
        const w = textOf(c).replace(/\s+/g, " ").trim();
        // Jump instructions are meaningless once the score is unrolled.
        if (w && !/coda|segno|d\.\s*[sc]\.|da capo|dal segno|^fine$/i.test(w))
          tempoText += `${tempoText ? " " : ""}${w}`;
      }
    }
  }
  if (tempoText) {
    const isTempo =
      soundTempo !== undefined ||
      /^(rit|rall|accel|a tempo|tempo|allegr|andant|adagio|moderato|lento|largo|presto|vivace|rubato|stringendo|allarg|meno|più|piu|poco|molto|ad lib|swing|♩|♪|𝅗𝅥)/i.test(
        tempoText,
      );
    out.push({
      onsetQ,
      kind: isTempo ? "tempo" : "text",
      text: tempoText.slice(0, 40),
      number: "1",
    });
  }
  return out;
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
    const instruments: Record<string, string> = {};
    for (const x of childrenNamed(sp, "score-instrument"))
      instruments[attrs(x).id ?? ""] = childText(x, "instrument-name").trim();
    partInfo.set(id, {
      instruments,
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
      instruments: {},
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
      const directions: XmlDirection[] = [];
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
          directions.push(
            ...parseDirection(el, (pos + (Number(childText(el, "offset")) || 0)) / divisions),
          );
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
          const sounds: string[] = [];
          const up = child(el, "unpitched");
          if (up) {
            // Where it sits on the staff: the lane of a rhythm part.
            const step = STEPS[childText(up, "display-step")];
            const octave = Number(childText(up, "display-octave"));
            if (step !== undefined && octave) midi = (octave + 1) * 12 + step;
            const ins = child(el, "instrument");
            sounds.push((ins && info.instruments[attrs(ins).id ?? ""]) || "");
          }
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
            if (midi >= 0) {
              lastEvent.pitches.push(midi);
              if (unpitched) lastEvent.sounds.push(sounds[0] ?? "");
            }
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
            sounds,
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
        directions,
      });
    });
    parts.push({ ...info, staves, measures, hasUnpitched });
  }
  return { title, key, parts };
}
