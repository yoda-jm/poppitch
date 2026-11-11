/** Minimal Standard MIDI File reader/rewriter (format 1, PPQ timing). */

export interface MidiNote {
  tick: number;
  offTick: number;
  pitch: number;
  velocity: number;
  channel: number;
}

export interface MidiTrack {
  name: string;
  notes: MidiNote[];
  raw: Uint8Array;
}

export interface TempoChange {
  tick: number;
  usPerQuarter: number;
}

export interface MidiFile {
  division: number;
  tracks: MidiTrack[];
  tempos: TempoChange[];
}

function vlq(d: Uint8Array, i: number): [number, number] {
  let v = 0;
  for (;;) {
    const b = d[i++]!;
    v = (v << 7) | (b & 0x7f);
    if (b < 0x80) return [v, i];
  }
}

export function parseMidi(data: Uint8Array): MidiFile {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (String.fromCharCode(...data.subarray(0, 4)) !== "MThd") throw new Error("Not a MIDI file");
  const ntr = dv.getUint16(10);
  const division = dv.getUint16(12);
  if (division & 0x8000) throw new Error("SMPTE MIDI timing is not supported");
  let i = 8 + dv.getUint32(4);
  const tracks: MidiTrack[] = [];
  const tempos: TempoChange[] = [];
  for (let t = 0; t < ntr; t++) {
    if (String.fromCharCode(...data.subarray(i, i + 4)) !== "MTrk")
      throw new Error("Bad MIDI track");
    const len = dv.getUint32(i + 4);
    const start = i;
    let j = i + 8;
    const end = j + len;
    let tick = 0;
    let rs = 0;
    let name = "";
    const open = new Map<number, MidiNote[]>();
    const notes: MidiNote[] = [];
    while (j < end) {
      let dt: number;
      [dt, j] = vlq(data, j);
      tick += dt;
      const st = data[j]!;
      if (st === 0xff) {
        const type = data[j + 1]!;
        const [l, k] = vlq(data, j + 2);
        const body = data.subarray(k, k + l);
        if (type === 0x51)
          tempos.push({ tick, usPerQuarter: (body[0]! << 16) | (body[1]! << 8) | body[2]! });
        if (type === 0x03 || type === 0x04) name = new TextDecoder().decode(body);
        j = k + l;
        continue;
      }
      if (st === 0xf0 || st === 0xf7) {
        const [l, k] = vlq(data, j + 1);
        j = k + l;
        continue;
      }
      if (st & 0x80) {
        rs = st;
        j++;
      }
      const hi = rs & 0xf0;
      const ch = rs & 0x0f;
      const a = data[j]!;
      const b = hi === 0xc0 || hi === 0xd0 ? 0 : data[j + 1]!;
      j += hi === 0xc0 || hi === 0xd0 ? 1 : 2;
      const key = ch * 128 + a;
      if (hi === 0x90 && b > 0) {
        const n: MidiNote = { tick, offTick: tick, pitch: a, velocity: b, channel: ch };
        notes.push(n);
        const q = open.get(key) ?? [];
        q.push(n);
        open.set(key, q);
      } else if (hi === 0x80 || (hi === 0x90 && b === 0)) {
        const q = open.get(key);
        const n = q?.shift();
        if (n) n.offTick = tick;
      }
    }
    tracks.push({ name, notes, raw: data.slice(start, end) });
    i = end;
  }
  tempos.sort((x, y) => x.tick - y.tick);
  if (tempos.length === 0 || tempos[0]!.tick > 0) tempos.unshift({ tick: 0, usPerQuarter: 500000 });
  return { division, tracks, tempos };
}

export class TempoMap {
  private readonly points: { tick: number; sec: number; us: number }[] = [];
  constructor(
    tempos: readonly TempoChange[],
    readonly division: number,
  ) {
    let sec = 0;
    let lastTick = 0;
    let us = 500000;
    for (const t of tempos) {
      sec += ((t.tick - lastTick) * us) / division / 1e6;
      lastTick = t.tick;
      us = t.usPerQuarter;
      this.points.push({ tick: t.tick, sec, us });
    }
    if (this.points.length === 0) this.points.push({ tick: 0, sec: 0, us });
  }
  seconds(tick: number): number {
    let p = this.points[0]!;
    for (const q of this.points) {
      if (q.tick > tick) break;
      p = q;
    }
    return p.sec + ((tick - p.tick) * p.us) / this.division / 1e6;
  }
  tick(seconds: number): number {
    let p = this.points[0]!;
    for (const q of this.points) {
      if (q.sec > seconds) break;
      p = q;
    }
    return p.tick + ((seconds - p.sec) * 1e6 * this.division) / p.us;
  }
  bpmAt(tick: number): number {
    let p = this.points[0]!;
    for (const q of this.points) {
      if (q.tick > tick) break;
      p = q;
    }
    return 60e6 / p.us;
  }
  /** Distinct tempo segments as (seconds, bpm), merging repeats of the same tempo. */
  segments(): { seconds: number; bpm: number }[] {
    const out: { seconds: number; bpm: number }[] = [];
    for (const p of this.points) {
      const bpm = Math.round((60e6 / p.us) * 1000) / 1000;
      if (out.length && Math.abs(out[out.length - 1]!.bpm - bpm) < 1e-3) continue;
      out.push({ seconds: p.sec, bpm });
    }
    return out;
  }
}

function writeVlq(v: number): number[] {
  const bytes = [v & 0x7f];
  v >>>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  return bytes;
}

/** A conductor track holding only the tempo changes. */
function tempoTrack(tempos: readonly TempoChange[]): Uint8Array {
  const body: number[] = [];
  let last = 0;
  for (const t of tempos) {
    body.push(
      ...writeVlq(t.tick - last),
      0xff,
      0x51,
      0x03,
      (t.usPerQuarter >> 16) & 0xff,
      (t.usPerQuarter >> 8) & 0xff,
      t.usPerQuarter & 0xff,
    );
    last = t.tick;
  }
  body.push(0x00, 0xff, 0x2f, 0x00);
  const out = new Uint8Array(8 + body.length);
  out.set([0x4d, 0x54, 0x72, 0x6b]);
  new DataView(out.buffer).setUint32(4, body.length);
  out.set(body, 8);
  return out;
}

/**
 * Builds a new MIDI file with a synthesized tempo track plus the selected tracks.
 * (MuseScore stores tempo events in the first instrument track, so tracks cannot be
 * dropped without moving the tempo map.) Program changes on non-drum channels of
 * tracks in `pianoTracks` are forced to `program`.
 */
export function rewriteMidi(
  data: Uint8Array,
  keep: ReadonlySet<number>,
  pianoTracks: ReadonlySet<number>,
  program: number,
  /** Playback speed: tempos are scaled so that everything lasts 1/rate as long. */
  rate = 1,
): Uint8Array {
  const midi = parseMidi(data);
  const tempos = midi.tempos.length ? midi.tempos : [{ tick: 0, usPerQuarter: 500000 }];
  const parts: Uint8Array[] = [
    tempoTrack(
      rate === 1
        ? midi.tempos
        : tempos.map((t) => ({ ...t, usPerQuarter: Math.round(t.usPerQuarter / rate) })),
    ),
  ];
  midi.tracks.forEach((t, idx) => {
    if (!keep.has(idx)) return;
    const raw = t.raw.slice();
    if (pianoTracks.has(idx)) patchPrograms(raw, program);
    // MuseScore writes tempo events in the first part's track too: scale them as well.
    if (rate !== 1) patchTempos(raw, rate);
    parts.push(raw);
  });
  const header = data.slice(0, 14);
  const hv = new DataView(header.buffer);
  hv.setUint16(8, 1);
  hv.setUint16(10, parts.length);
  const total = header.length + parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  out.set(header, 0);
  let o = header.length;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Scales every tempo meta event (FF 51 03) of a track chunk in place. */
function patchTempos(raw: Uint8Array, rate: number): void {
  let j = 8;
  let rs = 0;
  while (j < raw.length) {
    [, j] = vlq(raw, j);
    const st = raw[j]!;
    if (st === 0xff) {
      const type = raw[j + 1]!;
      const [l, k] = vlq(raw, j + 2);
      if (type === 0x51 && l === 3) {
        const us = (raw[k]! << 16) | (raw[k + 1]! << 8) | raw[k + 2]!;
        const v = Math.min(0xffffff, Math.round(us / rate));
        raw[k] = (v >> 16) & 0xff;
        raw[k + 1] = (v >> 8) & 0xff;
        raw[k + 2] = v & 0xff;
      }
      j = k + l;
      continue;
    }
    if (st === 0xf0 || st === 0xf7) {
      const [l, k] = vlq(raw, j + 1);
      j = k + l;
      continue;
    }
    if (st & 0x80) {
      rs = st;
      j++;
    }
    const hi = rs & 0xf0;
    j += hi === 0xc0 || hi === 0xd0 ? 1 : 2;
  }
}

function patchPrograms(raw: Uint8Array, program: number): void {
  let j = 8;
  let rs = 0;
  while (j < raw.length) {
    let dt: number;
    [dt, j] = vlq(raw, j);
    void dt;
    const st = raw[j]!;
    if (st === 0xff) {
      const [l, k] = vlq(raw, j + 2);
      j = k + l;
      continue;
    }
    if (st === 0xf0 || st === 0xf7) {
      const [l, k] = vlq(raw, j + 1);
      j = k + l;
      continue;
    }
    if (st & 0x80) {
      rs = st;
      j++;
    }
    const hi = rs & 0xf0;
    if (hi === 0xc0 && (rs & 0x0f) !== 9) raw[j] = program;
    j += hi === 0xc0 || hi === 0xd0 ? 1 : 2;
  }
}
