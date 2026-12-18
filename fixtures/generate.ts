/**
 * Generates the synthetic MusicXML fixtures in fixtures/scores (I02).
 * All content is invented for tests. Run: npx tsx fixtures/generate.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIV = 12; // divisions per quarter (divisible for triplets)

interface N {
  p: string; // "C4", "F#3", "Bb2", "r" (rest), "x" (unpitched)
  d: number; // duration in divisions
  lyric?: string | [string, string]; // verse 1 [, verse 2]
  chord?: string[]; // extra pitches (divisi)
  tie?: "start" | "stop" | "both";
  grace?: boolean;
  gliss?: "start" | "stop";
  fermata?: boolean;
  triplet?: boolean;
  breath?: boolean;
  voice?: number;
}

interface M {
  notes: N[];
  time?: [number, number];
  key?: number;
  tempo?: number;
  repeatStart?: boolean;
  repeatEnd?: boolean;
  ending?: { number: string; type: "start" | "stop" | "discontinue" };
  segno?: boolean;
  dalsegno?: boolean;
  tocoda?: boolean;
  coda?: boolean;
  rehearsal?: string;
  /** Dynamic, hairpin start and text at the start of the measure; hairpin stop at its end. */
  dynamic?: string;
  wedge?: "crescendo" | "diminuendo";
  wedgeStop?: boolean;
  words?: string;
  implicit?: boolean;
  /** Extra voice-2 notes, emitted after a <backup>. */
  voice2?: N[];
}

interface P {
  name: string;
  sound?: string; // instrument-sound
  program?: number;
  channel?: number;
  clef?: "G" | "F" | "percussion";
  measures: M[];
}

const STEP_RE = /^([A-G])([#b]?)(-?\d)$/;

function pitchXml(p: string): string {
  const m = STEP_RE.exec(p);
  if (!m) throw new Error(`bad pitch ${p}`);
  const alter = m[2] === "#" ? "<alter>1</alter>" : m[2] === "b" ? "<alter>-1</alter>" : "";
  return `<pitch><step>${m[1]}</step>${alter}<octave>${m[3]}</octave></pitch>`;
}

function isDotted(d: number): boolean {
  const q = d / DIV;
  return [3, 1.5, 0.75].some((v) => Math.abs(q - v) < 1e-9);
}

function typeOf(d: number): string {
  const q = isDotted(d) ? ((d / DIV) * 2) / 3 : d / DIV;
  if (q >= 4) return "whole";
  if (q >= 2) return "half";
  if (q >= 1) return "quarter";
  if (q >= 0.5) return "eighth";
  return "16th";
}

function noteXml(n: N, chordMember = false, pitchOverride?: string): string {
  const p = pitchOverride ?? n.p;
  const parts: string[] = ["<note>"];
  if (n.grace) parts.push('<grace slash="yes"/>');
  if (chordMember) parts.push("<chord/>");
  if (p === "r") parts.push("<rest/>");
  else if (p === "x")
    parts.push(
      "<unpitched><display-step>C</display-step><display-octave>5</display-octave></unpitched>",
    );
  else parts.push(pitchXml(p));
  if (!n.grace) parts.push(`<duration>${n.d}</duration>`);
  if (n.tie === "start" || n.tie === "both") parts.push('<tie type="start"/>');
  if (n.tie === "stop" || n.tie === "both") parts.push('<tie type="stop"/>');
  parts.push(`<voice>${n.voice ?? 1}</voice>`);
  parts.push(`<type>${n.grace ? "eighth" : typeOf(n.triplet ? (n.d * 3) / 2 : n.d)}</type>`);
  if (!n.grace && !n.triplet && isDotted(n.d)) parts.push("<dot/>");
  if (n.triplet)
    parts.push(
      "<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>",
    );
  const notations: string[] = [];
  if (n.tie === "start" || n.tie === "both") notations.push('<tied type="start"/>');
  if (n.tie === "stop" || n.tie === "both") notations.push('<tied type="stop"/>');
  if (n.gliss && !chordMember) notations.push(`<glissando type="${n.gliss}" line-type="wavy"/>`);
  if (n.fermata && !chordMember) notations.push("<fermata/>");
  if (n.breath && !chordMember) notations.push("<articulations><breath-mark/></articulations>");
  if (notations.length) parts.push(`<notations>${notations.join("")}</notations>`);
  if (!chordMember && n.lyric) {
    const verses = Array.isArray(n.lyric) ? n.lyric : [n.lyric];
    verses.forEach((t, i) => {
      if (!t) return;
      // "Frè-" begins a word, "-ti-" continues it, "-re" ends it.
      const b = t.length > 1 && t.endsWith("-");
      const a = t.length > 1 && t.startsWith("-");
      const syl = a ? (b ? "middle" : "end") : b ? "begin" : "single";
      const text = t.slice(a ? 1 : 0, b ? -1 : undefined);
      parts.push(
        `<lyric number="${i + 1}"><syllabic>${syl}</syllabic><text>${text}</text></lyric>`,
      );
    });
  }
  parts.push("</note>");
  return parts.join("");
}

function measureXml(m: M, idx: number, part: P, first: boolean): string {
  const out: string[] = [
    `<measure number="${m.implicit ? 0 : idx + 1}"${m.implicit ? ' implicit="yes"' : ""}>`,
  ];
  if (m.repeatStart || (m.ending && m.ending.type === "start")) {
    out.push('<barline location="left">');
    if (m.ending?.type === "start") out.push(`<ending number="${m.ending.number}" type="start"/>`);
    if (m.repeatStart) out.push('<repeat direction="forward"/>');
    out.push("</barline>");
  }
  if (first || m.time || m.key !== undefined) {
    out.push("<attributes>");
    if (first) out.push(`<divisions>${DIV}</divisions>`);
    if (first || m.key !== undefined) out.push(`<key><fifths>${m.key ?? 0}</fifths></key>`);
    if (first || m.time)
      out.push(
        `<time><beats>${(m.time ?? [4, 4])[0]}</beats><beat-type>${(m.time ?? [4, 4])[1]}</beat-type></time>`,
      );
    if (first) {
      const clef = part.clef ?? "G";
      out.push(
        clef === "percussion"
          ? "<clef><sign>percussion</sign></clef>"
          : clef === "F"
            ? "<clef><sign>F</sign><line>4</line></clef>"
            : "<clef><sign>G</sign><line>2</line></clef>",
      );
    }
    out.push("</attributes>");
  }
  const dir = (inner: string, sound: string) =>
    out.push(
      `<direction placement="above"><direction-type>${inner}</direction-type>${sound}</direction>`,
    );
  if (m.rehearsal) dir(`<rehearsal>${m.rehearsal}</rehearsal>`, "");
  if (m.tempo)
    dir(
      `<metronome><beat-unit>quarter</beat-unit><per-minute>${m.tempo}</per-minute></metronome>`,
      `<sound tempo="${m.tempo}"/>`,
    );
  if (m.dynamic) dir(`<dynamics><${m.dynamic}/></dynamics>`, "");
  if (m.wedge) dir(`<wedge type="${m.wedge}" number="1"/>`, "");
  if (m.words) dir(`<words>${m.words}</words>`, "");
  if (m.segno) dir("<segno/>", '<sound segno="segno"/>');
  if (m.coda) dir("<coda/>", '<sound coda="codab"/>');
  for (const n of m.notes) {
    out.push(noteXml(n));
    for (const c of n.chord ?? []) out.push(noteXml(n, true, c));
  }
  if (m.voice2) {
    const total = m.notes.reduce((s, n) => s + (n.grace ? 0 : n.d), 0);
    out.push(`<backup><duration>${total}</duration></backup>`);
    for (const n of m.voice2) out.push(noteXml({ ...n, voice: 2 }));
  }
  if (m.wedgeStop) dir('<wedge type="stop" number="1"/>', "");
  if (m.tocoda) dir("<words>To Coda</words>", '<sound tocoda="codab"/>');
  if (m.dalsegno) dir("<words>D.S. al Coda</words>", '<sound dalsegno="segno"/>');
  if (m.repeatEnd || (m.ending && m.ending.type !== "start")) {
    out.push('<barline location="right">');
    if (m.ending && m.ending.type !== "start")
      out.push(`<ending number="${m.ending.number}" type="${m.ending.type}"/>`);
    if (m.repeatEnd) out.push('<repeat direction="backward"/>');
    out.push("</barline>");
  }
  out.push("</measure>");
  return out.join("");
}

function score(title: string, parts: P[]): string {
  const list = parts
    .map(
      (p, i) =>
        `<score-part id="P${i + 1}"><part-name>${p.name}</part-name><score-instrument id="P${i + 1}-I1"><instrument-name>${p.name}</instrument-name>${p.sound ? `<instrument-sound>${p.sound}</instrument-sound>` : ""}</score-instrument><midi-instrument id="P${i + 1}-I1"><midi-channel>${p.channel ?? i + 1}</midi-channel><midi-program>${p.program ?? 53}</midi-program></midi-instrument></score-part>`,
    )
    .join("");
  const body = parts
    .map(
      (p, i) =>
        `<part id="P${i + 1}">${p.measures.map((m, k) => measureXml(m, k, p, k === 0)).join("")}</part>`,
    )
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0"><work><work-title>${title}</work-title></work><part-list>${list}</part-list>${body}</score-partwise>
`;
}

const q = (p: string, lyric?: N["lyric"], extra: Partial<N> = {}): N => ({
  p,
  d: DIV,
  lyric,
  ...extra,
});
const h = (p: string, lyric?: N["lyric"], extra: Partial<N> = {}): N => ({
  p,
  d: 2 * DIV,
  lyric,
  ...extra,
});
const w = (p: string, lyric?: N["lyric"], extra: Partial<N> = {}): N => ({
  p,
  d: 4 * DIV,
  lyric,
  ...extra,
});
const voice = (name: string, sound: string, clef: "G" | "F" = "G") => ({
  name,
  sound: `voice.${sound}`,
  clef,
});

const fixtures: Record<string, string> = {};

// 1. basic-satb: 4 parts, lyrics, ties, rests. 4 measures at 120 bpm.
fixtures["basic-satb"] = score("Basic SATB", [
  {
    ...voice("Soprano", "soprano"),
    measures: [
      { tempo: 120, notes: [q("C5", "la"), q("D5", "la"), h("E5", "la", { tie: "start" })] },
      { notes: [h("E5", undefined, { tie: "stop" }), q("r"), q("D5", "lu")] },
      { notes: [q("C5", "li"), q("B4", "li"), h("C5", "lo")] },
      { notes: [w("C5", "end")] },
    ],
  },
  {
    ...voice("Alto", "alto"),
    measures: [
      { notes: [q("A4", "la"), q("B4", "la"), h("C5", "la")] },
      { notes: [h("B4", "lo"), q("r"), q("B4", "lu")] },
      { notes: [q("A4", "li"), q("G4", "li"), h("A4", "lo")] },
      { notes: [w("A4", "end")] },
    ],
  },
  {
    ...voice("Tenor", "tenor", "G"),
    measures: [
      { notes: [q("E4", "la"), q("F4", "la"), h("G4", "la")] },
      { notes: [h("G4", "lo"), q("r"), q("G4", "lu")] },
      { notes: [q("E4", "li"), q("E4", "li"), h("E4", "lo")] },
      { notes: [w("E4", "end")] },
    ],
  },
  {
    ...voice("Bass", "bass", "F"),
    measures: [
      { notes: [q("A2", "la"), q("D3", "la"), h("C3", "la")] },
      { notes: [h("G2", "lo"), q("r"), q("G2", "lu")] },
      { notes: [q("A2", "li"), q("E2", "li"), h("A2", "lo")] },
      { notes: [w("A2", "end")] },
    ],
  },
]);

// 2. repeat-volta: |: m1 m2 [1. m3 :| [2. m4 | m5, two verses. m4 has only a verse-2
// line (sung on its single pass); m5 has two verses and one pass (a lost verse).
const rv = (pitch: string): M[] => [
  { tempo: 100, repeatStart: true, notes: [h(pitch, ["one", "three"]), h(pitch, ["two", "four"])] },
  { notes: [w(pitch, ["a", "b"])] },
  { ending: { number: "1", type: "start" }, notes: [w(pitch, ["first"])] },
  { ending: { number: "1", type: "stop" }, repeatEnd: true, notes: [w(pitch, ["again"])] },
  { ending: { number: "2", type: "start" }, notes: [w(pitch, ["", "second"])] },
  { ending: { number: "2", type: "discontinue" }, notes: [w(pitch, ["end", "lost"])] },
];
fixtures["repeat-volta"] = score("Repeat Volta", [
  { ...voice("Melody", "soprano"), measures: rv("G4") },
]);

// 3. ds-al-coda: m1, m2(segno), m3(to coda), m4, m5 (D.S. al coda), m6 (coda), m7.
fixtures["ds-al-coda"] = score("DS al Coda", [
  {
    ...voice("Melody", "alto"),
    measures: [
      { tempo: 120, notes: [w("C4", "intro")] },
      { segno: true, notes: [w("D4", "segno")] },
      { tocoda: true, notes: [w("E4", "tocoda")] },
      { notes: [w("F4", "middle")] },
      { dalsegno: true, notes: [w("G4", "ds")] },
      { coda: true, notes: [w("A4", "coda")] },
      { notes: [w("B4", "fine")] },
    ],
  },
]);

// 4. tempo-meter: 4/4 @90, 3/4 @120 (rehearsal B), 6/8.
fixtures["tempo-meter"] = score("Tempo Meter", [
  {
    ...voice("Melody", "tenor"),
    measures: [
      {
        tempo: 90,
        rehearsal: "A",
        dynamic: "p",
        wedge: "crescendo",
        wedgeStop: true,
        notes: [q("C4", "a"), q("D4", "b"), q("E4", "c"), q("F4", "d")],
      },
      {
        time: [3, 4],
        tempo: 120,
        rehearsal: "B",
        dynamic: "f",
        words: "Solo",
        notes: [q("G4", "e"), q("F4", "f"), q("E4", "g")],
      },
      {
        time: [6, 8],
        words: "rit.",
        notes: [
          { p: "D4", d: 1.5 * DIV, lyric: "h" },
          { p: "C4", d: 1.5 * DIV, lyric: "i" },
        ],
      },
      { notes: [{ p: "C4", d: 3 * DIV, lyric: "j" }] },
    ],
  },
]);

// 5. fermata on the last note of measure 2.
fixtures["fermata"] = score("Fermata", [
  {
    ...voice("Melody", "soprano"),
    measures: [
      { tempo: 120, notes: [q("C5", "a"), q("D5", "b"), h("E5", "c")] },
      { notes: [h("D5", "d"), h("C5", "e", { fermata: true })] },
      { notes: [w("C5", "f")] },
    ],
  },
]);

// 6. tuplets + grace notes.
fixtures["tuplets-grace"] = score("Tuplets Grace", [
  {
    ...voice("Melody", "alto"),
    measures: [
      {
        tempo: 100,
        notes: [
          { p: "C4", d: DIV, lyric: "a" },
          { p: "D4", d: 0, grace: true },
          { p: "E4", d: DIV, lyric: "b" },
          { p: "F4", d: (2 * DIV) / 3, triplet: true, lyric: "c" },
          { p: "G4", d: (2 * DIV) / 3, triplet: true, lyric: "d" },
          { p: "A4", d: (2 * DIV) / 3, triplet: true, lyric: "e" },
        ],
      },
      { notes: [w("G4", "f")] },
    ],
  },
]);

// 7. pickup measure (one beat) then 2 full measures.
fixtures["pickup"] = score("Pickup", [
  {
    ...voice("Melody", "soprano"),
    measures: [
      { tempo: 120, implicit: true, notes: [q("G4", "up")] },
      { notes: [q("C5", "a"), q("C5", "b"), q("D5", "c"), q("E5", "d")] },
      { notes: [w("C5", "e")] },
    ],
  },
]);

// 8. divisi: chords on one staff, and two voices on one staff.
fixtures["divisi"] = score("Divisi", [
  {
    ...voice("Bass", "bass", "F"),
    measures: [
      { tempo: 120, notes: [h("G2", "dim", { chord: ["G3"] }), h("A2", "dam")] },
      { notes: [h("C3", "ho"), h("E3", "ha")], voice2: [h("A2"), h("C3")] },
      { notes: [w("D3", "end", { chord: ["F#3"] })] },
    ],
  },
]);

// 9. naming: duplicate names, voice on a piano instrument with lyrics, percussion, piano without lyrics.
fixtures["naming"] = score("Naming", [
  {
    name: "Soprano",
    sound: "voice.soprano",
    measures: [{ tempo: 120, notes: [w("C5", "a")] }, { notes: [w("D5", "b")] }],
  },
  {
    name: "Soprano",
    sound: "voice.soprano",
    measures: [{ notes: [w("A4", "a")] }, { notes: [w("B4", "b")] }],
  },
  {
    name: "Voix",
    sound: "keyboard.piano",
    program: 0,
    measures: [{ notes: [w("E4", "a")] }, { notes: [w("F4", "b")] }],
  },
  {
    name: "Piano",
    sound: "keyboard.piano",
    program: 0,
    measures: [{ notes: [w("C4")] }, { notes: [w("G3")] }],
  },
  {
    name: "Body percussion",
    sound: "drum.group.set",
    channel: 10,
    clef: "percussion",
    measures: [
      { notes: [q("x"), q("x"), q("x"), q("x")] },
      { notes: [q("x"), q("x"), q("x"), q("x")] },
    ],
  },
]);

// 10. glissando between two notes.
fixtures["gliss"] = score("Gliss", [
  {
    ...voice("Melody", "tenor"),
    measures: [
      {
        tempo: 100,
        notes: [h("C4", "slide", { gliss: "start" }), h("G4", "up", { gliss: "stop" })],
      },
      { notes: [w("G4", "end")] },
    ],
  },
]);

// 11. e2e-drone: sustained A3 for the Alto (fake-mic E2E tests), with a second part as accompaniment.
const drone = (pitch: string, lyric: string): M[] =>
  Array.from({ length: 8 }, (_, i) => ({
    ...(i === 0 ? { tempo: 120 } : {}),
    notes: [w(pitch, `${lyric}${i + 1}`)],
  }));
fixtures["e2e-drone"] = score("E2E Drone", [
  { ...voice("Alto", "alto"), measures: drone("A3", "a") },
  { ...voice("Bass", "bass", "F"), measures: drone("A2", "o") },
]);

// 12. demo-frere-jacques: the traditional round for three voices (public domain), the demo song of
// the README. Each voice sings the tune twice, entering two bars after the previous one.
const e = (p: string, lyric?: N["lyric"]): N => ({ p, d: DIV / 2, lyric });
const tune = (o: number): M[] => {
  const n = (x: string) => x.replace(/\d/, (d) => String(Number(d) + o));
  const line1: M = {
    notes: [q(n("F4"), "Frè-"), q(n("G4"), "-re"), q(n("A4"), "Jac-"), q(n("F4"), "-ques")],
  };
  const line2: M = { notes: [q(n("A4"), "Dor-"), q(n("Bb4"), "-mez"), h(n("C5"), "vous")] };
  const line3: M = {
    notes: [
      e(n("C5"), "Son-"),
      e(n("D5"), "-nez"),
      e(n("C5"), "les"),
      e(n("Bb4"), "ma-"),
      q(n("A4"), "-ti-"),
      q(n("F4"), "-nes"),
    ],
  };
  const line4: M = { notes: [q(n("F4"), "ding"), q(n("C4"), "ding"), h(n("F4"), "dong")] };
  const once = [line1, line1, line2, line2, line3, line3, line4, line4];
  return [...once, ...once];
};
const rest = (bars: number): M[] => Array.from({ length: bars }, () => ({ notes: [w("r")] }));
const round = (o: number, before: number): M[] => {
  const ms = [...rest(before), ...tune(o), ...rest(4 - before)];
  ms[0] = { ...ms[0]!, tempo: 100, key: -1, ...(before === 0 ? { dynamic: "mf" } : {}) };
  ms[before] = { ...ms[before]!, ...(before ? { dynamic: "mf" } : {}) };
  return ms;
};
fixtures["demo-frere-jacques"] = score("Frère Jacques (round)", [
  { ...voice("Soprano", "soprano"), measures: round(0, 0) },
  { ...voice("Alto", "alto"), measures: round(0, 2) },
  { ...voice("Men", "baritone", "F"), measures: round(-1, 4) },
]);

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "scores");
mkdirSync(outDir, { recursive: true });
for (const [name, xml] of Object.entries(fixtures))
  writeFileSync(join(outDir, `${name}.musicxml`), xml);
console.log(`Wrote ${Object.keys(fixtures).length} fixtures to ${outDir}`);
