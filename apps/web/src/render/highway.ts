/**
 * Note highway (specs/05-visual-design.md): horizontal scrolling targets with a fixed
 * playhead, eased automatic vertical zoom, glowing note bars and the live voice wave.
 * Plain Canvas 2D, allocation-light, DPR aware.
 */
import type { Mark, MeasureOccurrence, Note } from "@poppitch/schema";
import {
  CENTRE_WINDOW_S,
  centreAtEnd,
  centrePitches,
  isVoicedFrame,
  midiName,
} from "@poppitch/core";

/** Width of the piano keyboard drawn on the left of the highway (CSS px). */
export const KEYBOARD_WIDTH = 46;
const BLACK_KEYS = new Set([1, 3, 6, 8, 10]);
const isBlack = (m: number) => BLACK_KEYS.has(((m % 12) + 12) % 12);

/** Largest pitch step (semitones) drawn as a line between two consecutive frames. */
const MAX_DRAWN_JUMP = 3;

/** First index with t >= time (trace ascending in time). */
function lowerBound(trace: readonly TracePoint[], time: number): number {
  let lo = 0;
  let hi = trace.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (trace[mid]!.t < time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export interface TracePoint {
  t: number;
  midi: number; // NaN when unvoiced
  conf: number;
  db: number;
}

export interface NoteMarker {
  noteId: string;
  status: "ok" | "note" | "toWork" | "uncertain" | "missed";
  attack: "below" | "above" | "on" | null;
  convergedAt: number | null;
}

export interface HighwayState {
  now: number;
  notes: readonly Note[];
  measures: readonly MeasureOccurrence[];
  /** Dynamics, hairpins, tempo and text markings of the part (scroll with the notes). */
  marks?: readonly Mark[];
  /** Tempo map, to label tempo changes that have no written marking. */
  tempoMap?: readonly { seconds: number; bpm: number }[];
  /** Live or recorded voice trace, in performance time, ascending. */
  trace: readonly TracePoint[];
  /** Second trace for comparisons (drawn dashed). */
  traceB?: readonly TracePoint[];
  toleranceCents: number;
  /**
   * Performance seconds per real second for the traces (playback speed; 1 = as written):
   * the perceived-pitch window stays one real vibrato cycle long.
   */
  timeScale?: number;
  loop: { a: number; b: number } | null;
  /** noteId -> fraction of the note sung within tolerance (0–1), live. */
  lit: ReadonlyMap<string, number>;
  markers?: ReadonlyMap<string, NoteMarker>;
  selectedNoteId?: string | null;
  showTargets: boolean;
  showLyrics: boolean;
  showCents: boolean;
  reducedMotion: boolean;
  pxPerSecond: number;
  /** Fraction of the width where the playhead sits. */
  playheadX: number;
  tonic: number | null;
  countIn: { beatPulse: number } | null;
  /** Keys lit on the keyboard besides the notes sounding (the first note given before a take). */
  keysOn?: readonly number[];
  /**
   * A rhythm part: its lanes (staff positions) named after their sounds, drawn instead of the
   * keyboard; no voice trace.
   */
  rhythmLanes?: readonly { midi: number; label: string }[];
}

interface Palette {
  bg0: string;
  bg1: string;
  line: string;
  lineStrong: string;
  text: string;
  textDim: string;
  target: string;
  targetLit: string;
  accent: string;
  sharp: string;
  flat: string;
  ok: string;
  warn: string;
  loop: string;
  laneWhite: string;
  laneBlack: string;
  keyWhite: string;
  keyBlack: string;
  keyEdge: string;
  keyLabel: string;
  /** Outline of target notes (empty: none). */
  noteStroke: string;
}

function readPalette(el: HTMLElement): Palette {
  const cs = getComputedStyle(el);
  const v = (name: string, fb: string) => cs.getPropertyValue(name).trim() || fb;
  return {
    bg0: v("--hw-bg0", "#140f26"),
    bg1: v("--hw-bg1", "#22183f"),
    line: v("--hw-line", "rgba(255,255,255,0.06)"),
    lineStrong: v("--hw-line-strong", "rgba(255,255,255,0.16)"),
    text: v("--hw-text", "rgba(255,255,255,0.85)"),
    textDim: v("--hw-text-dim", "rgba(255,255,255,0.45)"),
    target: v("--target", "#6fd3ff"),
    targetLit: v("--hw-target-lit", "#c8f1ff"),
    accent: v("--accent", "#ff6fae"),
    sharp: v("--hw-sharp", "#ffb35c"),
    flat: v("--hw-flat", "#8f9bff"),
    ok: v("--hw-ok", "#7cf0b4"),
    warn: v("--hw-warn", "#ffb35c"),
    loop: v("--hw-loop", "rgba(255,111,174,0.08)"),
    laneWhite: v("--hw-lane-white", "rgba(255,255,255,0.055)"),
    laneBlack: v("--hw-lane-black", "rgba(0,0,0,0.28)"),
    keyWhite: v("--hw-key-white", "#ece8f6"),
    keyBlack: v("--hw-key-black", "#1b1530"),
    keyEdge: v("--hw-key-edge", "rgba(20,15,38,0.55)"),
    keyLabel: v("--hw-key-label", "#4a3f6b"),
    noteStroke: v("--hw-note-stroke", ""),
  };
}

/**
 * Tempo labels: written tempo marks, plus "♩=N" where the played tempo settles on a new value
 * (a ritardando made of many small steps is labelled once it lands).
 */
function tempoLabels(
  marks: readonly Mark[],
  tempoMap: readonly { seconds: number; bpm: number }[],
): Mark[] {
  const out: Mark[] = marks.filter((m) => m.kind === "tempo");
  let last = NaN;
  tempoMap.forEach((t, i) => {
    const next = tempoMap[i + 1]?.seconds ?? Infinity;
    if (next - t.seconds < 1.5) return;
    const bpm = Math.round(t.bpm);
    if (bpm === last) return;
    last = bpm;
    const written = out.some(
      (m) => /=\s*\d/.test(m.text) && Math.abs(m.startSeconds - t.seconds) < 0.25,
    );
    if (!written)
      out.push({ kind: "tempo", startSeconds: t.seconds, endSeconds: null, text: `♩=${bpm}` });
  });
  return out.sort((a, b) => a.startSeconds - b.startSeconds);
}

export class Highway {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private palette: Palette;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private lo = 48;
  private hi = 72;
  private lastDraw = 0;
  private tempoCache: { key: unknown; key2: unknown; marks: Mark[] } | null = null;
  /** Note ids under pointer positions for hit testing (review mode). */
  private hits: { id: string; x0: number; x1: number; y0: number; y1: number }[] = [];
  /** Geometry of the last frame's pitch axis (for clicks on the keyboard). */
  private axis: { top: number; sh: number; yTop: number; yBottom: number } | null = null;
  /** A key pressed by a click, lit until `until` (performance.now() ms). */
  private pressed: { midi: number; until: number } | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const c = canvas.getContext("2d", { alpha: false });
    if (!c) throw new Error("Canvas 2D unavailable");
    this.ctx = c;
    this.palette = readPalette(canvas);
  }

  refreshTheme(): void {
    this.palette = readPalette(this.canvas);
  }

  resize(): void {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = Math.max(1, r.width);
    this.h = Math.max(1, r.height);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
  }

  /** Initial pitch range, without easing. */
  fitRange(notes: readonly Note[]): void {
    const all = notes.flatMap((n) => n.pitches);
    if (!all.length) return;
    const [lo, hi] = this.paddedRange(Math.min(...all), Math.max(...all));
    this.lo = lo;
    this.hi = hi;
  }

  hitTest(x: number, y: number): string | null {
    for (const h of this.hits)
      if (x >= h.x0 - 4 && x <= h.x1 + 4 && y >= h.y0 - 8 && y <= h.y1 + 8) return h.id;
    return null;
  }

  /** The key of the keyboard at (x, y) as a MIDI number, or null outside the keyboard. */
  keyAt(x: number, y: number): number | null {
    const a = this.axis;
    if (!a || x < 0 || x > KEYBOARD_WIDTH || y < a.yTop || y > a.yBottom) return null;
    const pos = this.hi - (y - a.top) / a.sh;
    const near = Math.round(pos);
    // A black key only covers the left part of the keyboard; to its right, the white key's edge.
    if (isBlack(near) && x > Math.round(KEYBOARD_WIDTH * 0.6))
      return pos > near ? near + 1 : near - 1;
    return near;
  }

  /** Lights a key for a moment (feedback for a click on the keyboard). */
  press(midi: number, ms = 900): void {
    this.pressed = { midi, until: performance.now() + ms };
  }

  /** Performance time at a canvas x coordinate (for scrubbing). */
  timeAt(x: number, s: HighwayState): number {
    return s.now + (x - this.w * s.playheadX) / s.pxPerSecond;
  }

  private paddedRange(min: number, max: number): [number, number] {
    let lo = min - 3;
    let hi = max + 3;
    if (hi - lo < 12) {
      const c = (hi + lo) / 2;
      lo = c - 6;
      hi = c + 6;
    }
    return [lo, hi];
  }

  draw(s: HighwayState): void {
    if (this.w <= 1) this.resize();
    const ctx = this.ctx;
    const p = this.palette;
    const W = this.w;
    const H = this.h;
    const now = performance.now();
    const dt = this.lastDraw ? Math.min(0.1, (now - this.lastDraw) / 1000) : 0;
    this.lastDraw = now;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // --- Auto vertical zoom on upcoming notes (eased, 05 §1) ---
    const px = s.pxPerSecond;
    const x0 = W * s.playheadX;
    const tLeft = s.now - x0 / px;
    const tRight = s.now + (W - x0) / px;
    let vmin = Infinity;
    let vmax = -Infinity;
    for (const n of s.notes) {
      if (n.endSeconds < s.now - 1 || n.startSeconds > s.now + 6) continue;
      for (const m of n.pitches) {
        vmin = Math.min(vmin, m);
        vmax = Math.max(vmax, m);
      }
    }
    if (Number.isFinite(vmin)) {
      const [tlo, thi] = this.paddedRange(vmin, vmax);
      const k = dt > 0 && !s.reducedMotion ? 1 - Math.exp(-dt / 0.3) : 1;
      this.lo += (tlo - this.lo) * k;
      this.hi += (thi - this.hi) * k;
    }
    const marks = s.marks ?? [];
    if (s.tempoMap && (this.tempoCache?.key !== s.tempoMap || this.tempoCache.key2 !== s.marks))
      this.tempoCache = { key: s.tempoMap, key2: s.marks, marks: tempoLabels(marks, s.tempoMap) };
    const tempos = this.tempoCache?.marks ?? marks.filter((m) => m.kind === "tempo");
    const hasMarks = marks.length > 0 || tempos.length > 1;
    const top = hasMarks ? 56 : 26;
    const bottom = s.showLyrics ? 30 : 10;
    const semis = this.hi - this.lo;
    const sh = (H - top - bottom) / semis;
    const yOf = (midi: number) => top + (this.hi - midi) * sh;
    const xOf = (t: number) => x0 + (t - s.now) * px;

    // --- Background ---
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, p.bg1);
    g.addColorStop(1, p.bg0);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // --- Loop region ---
    if (s.loop) {
      const a = Math.max(0, xOf(s.loop.a));
      const b = Math.min(W, xOf(s.loop.b));
      if (b > a) {
        ctx.fillStyle = p.loop;
        ctx.fillRect(a, 0, b - a, H);
      }
    }

    // --- Semitone lanes: one row per semitone, black-key rows darker (piano roll) ---
    const plotTop = top - 6;
    const plotBottom = H - bottom;
    for (let m = Math.floor(this.lo) - 1; m <= Math.ceil(this.hi) + 1; m++) {
      const y0 = Math.max(plotTop, yOf(m + 0.5));
      const y1 = Math.min(plotBottom, yOf(m - 0.5));
      if (y1 <= y0) continue;
      ctx.fillStyle = isBlack(m) ? p.laneBlack : p.laneWhite;
      ctx.fillRect(0, y0, W, y1 - y0);
      if (s.tonic !== null && (((m - s.tonic) % 12) + 12) % 12 === 0) {
        ctx.fillStyle = p.loop;
        ctx.fillRect(0, y0, W, y1 - y0);
      }
      // Separators where two white rows touch (B|C, E|F); octave boundary (B|C) stronger.
      const pc = ((m % 12) + 12) % 12;
      if ((pc === 0 || pc === 5) && yOf(m - 0.5) <= plotBottom) {
        const yb = Math.round(yOf(m - 0.5)) + 0.5;
        ctx.strokeStyle = pc === 0 ? p.lineStrong : p.line;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, yb);
        ctx.lineTo(W, yb);
        ctx.stroke();
      }
    }

    // --- Measures ---
    ctx.textBaseline = "top";
    for (const m of s.measures) {
      if (m.endSeconds < tLeft || m.startSeconds > tRight) continue;
      const x = xOf(m.startSeconds);
      ctx.strokeStyle = p.lineStrong;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, top - 6);
      ctx.lineTo(Math.round(x) + 0.5, H - bottom);
      ctx.stroke();
      ctx.fillStyle = p.textDim;
      ctx.fillText(m.number, x + 3, 4);
      if (m.rehearsalMark) {
        ctx.fillStyle = p.accent;
        ctx.font = "bold 12px system-ui, sans-serif";
        ctx.fillText(m.rehearsalMark, x + 3, 13);
        ctx.font = "10px system-ui, sans-serif";
      }
    }

    // --- Markings row: dynamics, hairpins, tempo and text (05 §1) ---
    if (hasMarks) {
      const ym = 42;
      const edge = KEYBOARD_WIDTH + 6;
      const dynFont = "italic bold 15px Georgia, 'Times New Roman', serif";
      const tempoFont = "bold 11px system-ui, sans-serif";
      ctx.textBaseline = "middle";
      ctx.font = dynFont;
      const dyns = marks.filter((m) => m.kind === "dynamic");
      const dynAt = (t: number) => dyns.find((d) => Math.abs(d.startSeconds - t) < 0.05);
      for (const m of marks) {
        if (m.kind === "tempo" || m.kind === "dynamic") continue;
        let xa = xOf(m.startSeconds);
        let xb = m.endSeconds !== null ? xOf(m.endSeconds) : xa;
        if (xb < -40 || xa > W) continue;
        if (m.kind === "crescendo" || m.kind === "diminuendo") {
          // Leave room for a dynamic written where the hairpin starts or ends.
          const d0 = dynAt(m.startSeconds);
          if (d0) xa += ctx.measureText(d0.text).width + 5;
          if (m.endSeconds !== null && dynAt(m.endSeconds)) xb -= 5;
          if (xb - xa < 8) continue;
          // Hairpin: closed at the soft side, 12 px open at the loud side.
          const [l, r] = m.kind === "crescendo" ? [0, 6] : [6, 0];
          ctx.strokeStyle = p.text;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(xa, ym - l);
          ctx.lineTo(xb, ym - r);
          ctx.moveTo(xa, ym + l);
          ctx.lineTo(xb, ym + r);
          ctx.stroke();
        } else {
          ctx.fillStyle = p.textDim;
          ctx.font = "italic 11px system-ui, sans-serif";
          ctx.fillText(m.text, xa, ym);
          ctx.font = dynFont;
        }
      }
      // Dynamics and tempo: the one in force stays pinned at the left edge (dimmed) until the
      // next one pushes it out, so the current marking is always readable.
      const pinned = (
        list: readonly Mark[],
        font: string,
        y: number,
        color: string,
        dx: number,
      ) => {
        ctx.font = font;
        ctx.fillStyle = color;
        let cur = -1;
        for (let k = 0; k < list.length; k++) if (xOf(list[k]!.startSeconds) + dx < edge) cur = k;
        for (let k = Math.max(0, cur); k < list.length; k++) {
          const m = list[k]!;
          let x = xOf(m.startSeconds) + dx;
          if (x > W) break;
          if (k === cur) {
            const next = list[k + 1];
            const wText = ctx.measureText(m.text).width;
            x = edge;
            if (next) x = Math.min(x, xOf(next.startSeconds) + dx - wText - 8);
            ctx.globalAlpha = 0.6;
          }
          ctx.fillText(m.text, x, y);
          ctx.globalAlpha = 1;
        }
      };
      pinned(dyns, dynFont, ym, p.text, 0);
      pinned(tempos, tempoFont, 30, p.accent, 3);
      ctx.font = "10px system-ui, sans-serif";
      ctx.textBaseline = "top";
    }

    // --- Target notes ---
    const band = Math.max(6, ((2 * s.toleranceCents) / 100) * sh);
    this.hits = [];
    if (s.showTargets) {
      let prev: Note | null = null;
      for (const n of s.notes) {
        if (n.endSeconds < tLeft || n.startSeconds > tRight) {
          prev = n;
          continue;
        }
        const xa = xOf(n.startSeconds);
        const xb = Math.max(xa + 3, xOf(n.endSeconds) - 2);
        const inLoop = !s.loop || (n.endSeconds > s.loop.a && n.startSeconds < s.loop.b);
        const lit = s.lit.get(n.id) ?? 0;
        const marker = s.markers?.get(n.id);
        for (const m of n.pitches) {
          const y = yOf(m);
          const bh = n.pitches.length > 1 ? band * 0.8 : band;
          // glissando connector from the previous note
          if (n.flags.includes("glissandoIn") && prev) {
            const py = yOf(prev.pitches[0]!);
            ctx.strokeStyle = p.target;
            ctx.globalAlpha = 0.5;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(xOf(prev.endSeconds), py);
            ctx.lineTo(xa + 6, y);
            ctx.stroke();
            ctx.globalAlpha = 1;
          }
          ctx.globalAlpha = inLoop ? 0.9 : 0.35;
          roundRect(ctx, xa, y - bh / 2, xb - xa, bh, bh / 2);
          ctx.fillStyle = p.target;
          ctx.fill();
          if (lit > 0) {
            // Lit part of the bar: glow proportional to the in-tune share (05 §2).
            ctx.save();
            ctx.globalAlpha = Math.min(1, 0.35 + lit);
            ctx.shadowColor = p.targetLit;
            ctx.shadowBlur = s.reducedMotion ? 0 : 12;
            roundRect(
              ctx,
              xa,
              y - bh / 2,
              (xb - xa) * Math.min(1, Math.max(lit, 0.05)),
              bh,
              bh / 2,
            );
            ctx.fillStyle = p.targetLit;
            ctx.fill();
            ctx.restore();
          }
          if (p.noteStroke) {
            roundRect(ctx, xa, y - bh / 2, xb - xa, bh, bh / 2);
            ctx.strokeStyle = p.noteStroke;
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }
          if (marker) this.drawMarker(marker, xa, xb, y, bh, n, s, xOf);
          if (s.selectedNoteId === n.id) {
            ctx.strokeStyle = p.accent;
            ctx.lineWidth = 2;
            roundRect(ctx, xa - 2, y - bh / 2 - 2, xb - xa + 4, bh + 4, bh / 2 + 2);
            ctx.stroke();
          }
          this.hits.push({ id: n.id, x0: xa, x1: xb, y0: y - bh / 2, y1: y + bh / 2 });
        }
        if (n.pitches.length > 1) {
          ctx.globalAlpha = 0.8;
          ctx.fillStyle = p.text;
          ctx.fillText("÷", xa - 9, yOf(Math.max(...n.pitches)) - 6);
        }
        ctx.globalAlpha = 1;
        if (s.showLyrics && n.lyric && xb - xa > 4) {
          ctx.fillStyle = inLoop ? p.text : p.textDim;
          ctx.font = "12px system-ui, sans-serif";
          ctx.textBaseline = "top";
          const y = Math.min(H - bottom + 6, yOf(Math.min(...n.pitches)) + band / 2 + 3);
          ctx.fillText(
            n.lyric.text +
              (n.lyric.syllabic === "begin" || n.lyric.syllabic === "middle" ? "-" : ""),
            xa,
            y,
          );
          ctx.font = "10px system-ui, sans-serif";
        }
        prev = n;
      }
    }

    // --- Voice traces ---
    if (s.traceB) this.drawTrace(s.traceB, s, xOf, yOf, true);
    this.drawTrace(s.trace, s, xOf, yOf, false);

    // --- Playhead ---
    ctx.save();
    const pulse = s.countIn ? s.countIn.beatPulse : 0;
    ctx.strokeStyle = p.accent;
    ctx.globalAlpha = 0.85;
    ctx.lineWidth = 2 + pulse * 3;
    if (!s.reducedMotion) {
      ctx.shadowColor = p.accent;
      ctx.shadowBlur = 10 + pulse * 20;
    }
    ctx.beginPath();
    ctx.moveTo(x0, top - 10);
    ctx.lineTo(x0, H - bottom + 4);
    ctx.stroke();
    ctx.restore();

    // Tip: current pitch, arrow and cents readout.
    const last = s.trace.length ? s.trace[s.trace.length - 1]! : null;
    const tipMidi = last ? centreAtEnd(s.trace, CENTRE_WINDOW_S * (s.timeScale ?? 1)) : NaN;
    if (last && !Number.isNaN(tipMidi) && s.now - last.t < 0.15) {
      // Tip of the perceived-pitch ribbon: no vibrato flicker on the arrow and readout.
      const y = yOf(tipMidi);
      const dev = this.deviation(last.t, tipMidi, s.notes);
      ctx.fillStyle = p.text;
      ctx.beginPath();
      ctx.arc(x0, y, 5, 0, Math.PI * 2);
      ctx.fill();
      if (dev !== null && Math.abs(dev) > s.toleranceCents) {
        ctx.fillStyle = dev > 0 ? p.sharp : p.flat;
        ctx.font = "bold 13px system-ui, sans-serif";
        ctx.textBaseline = "middle";
        ctx.fillText(dev > 0 ? "▲" : "▼", x0 + 8, y);
      }
      if (s.showCents && dev !== null) {
        ctx.fillStyle = p.text;
        ctx.font = "11px system-ui, sans-serif";
        ctx.textBaseline = "middle";
        ctx.fillText(`${dev > 0 ? "+" : ""}${Math.round(dev / 5) * 5}`, x0 + 22, y);
      }
    }

    // --- Piano keyboard (left), over the scrolling content ---
    const sounding = new Set<number>();
    for (const n of s.notes) {
      if (n.startSeconds > s.now) break;
      if (n.endSeconds > s.now) for (const m of n.pitches) sounding.add(m);
    }
    for (const m of s.keysOn ?? []) sounding.add(m);
    if (this.pressed && now < this.pressed.until) sounding.add(this.pressed.midi);
    this.axis = { top, sh, yTop: plotTop, yBottom: plotBottom };
    const sung =
      last && !Number.isNaN(tipMidi) && s.now - last.t < 0.15 ? Math.round(tipMidi) : null;
    const sungDev = sung !== null && last ? this.deviation(last.t, tipMidi, s.notes) : null;
    if (s.rhythmLanes) this.drawLanes(s.rhythmLanes, yOf, plotTop, plotBottom, sh, sounding);
    else this.drawKeyboard(yOf, plotTop, plotBottom, sh, sounding, sung, sungDev, s.toleranceCents);
  }

  /** Rhythm parts: one named row per lane on the left, lit while one of its notes sounds. */
  private drawLanes(
    lanes: readonly { midi: number; label: string }[],
    yOf: (m: number) => number,
    yTop: number,
    yBottom: number,
    sh: number,
    sounding: ReadonlySet<number>,
  ): void {
    const ctx = this.ctx;
    const p = this.palette;
    const KW = KEYBOARD_WIDTH;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, yTop, KW + 2, yBottom - yTop);
    ctx.clip();
    ctx.fillStyle = p.keyBlack;
    ctx.fillRect(0, yTop, KW, yBottom - yTop);
    ctx.font = `${sh > 11 ? 10 : 8}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const l of lanes) {
      const y0 = yOf(l.midi + 0.5);
      const y1 = yOf(l.midi - 0.5);
      ctx.fillStyle = sounding.has(l.midi) ? p.target : p.keyWhite;
      ctx.fillRect(0, y0 + 0.5, KW, y1 - y0 - 1);
      ctx.fillStyle = p.keyLabel;
      let text = l.label || "•";
      while (text.length > 1 && ctx.measureText(text).width > KW - 4) text = text.slice(0, -1);
      ctx.fillText(text, KW / 2, (y0 + y1) / 2);
    }
    ctx.fillStyle = p.lineStrong;
    ctx.fillRect(KW, yTop, 1, yBottom - yTop);
    ctx.restore();
  }

  private drawKeyboard(
    yOf: (m: number) => number,
    yTop: number,
    yBottom: number,
    sh: number,
    sounding: ReadonlySet<number>,
    sung: number | null,
    sungDev: number | null,
    toleranceCents: number,
  ): void {
    const ctx = this.ctx;
    const p = this.palette;
    const KW = KEYBOARD_WIDTH;
    const BW = Math.round(KW * 0.6);
    const lo = Math.floor(this.lo) - 1;
    const hi = Math.ceil(this.hi) + 1;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, yTop, KW + 2, yBottom - yTop);
    ctx.clip();
    ctx.fillStyle = p.keyBlack;
    ctx.fillRect(0, yTop, KW, yBottom - yTop);
    const sungColour =
      sungDev === null
        ? p.text
        : Math.abs(sungDev) <= toleranceCents
          ? p.ok
          : sungDev > 0
            ? p.sharp
            : p.flat;
    // White keys span their row plus half of each neighbouring black row (as on a real keyboard).
    for (let m = lo; m <= hi; m++) {
      if (isBlack(m)) continue;
      const up = isBlack(m + 1) ? 1 : 0.5;
      const down = isBlack(m - 1) ? 1 : 0.5;
      const y0 = yOf(m + up);
      const y1 = yOf(m - down);
      ctx.fillStyle = sounding.has(m) ? p.target : p.keyWhite;
      ctx.fillRect(0, y0, KW, y1 - y0);
      ctx.fillStyle = p.keyEdge;
      ctx.fillRect(0, Math.round(y1) - 0.5, KW, 1);
      if (m % 12 === 0 && sh > 6) {
        ctx.fillStyle = p.keyLabel;
        ctx.font = `${sh > 11 ? 10 : 8}px system-ui, sans-serif`;
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        ctx.fillText(midiName(m), KW - 3, (yOf(m) + y1) / 2 - 0.5);
        ctx.textAlign = "left";
      }
    }
    for (let m = lo; m <= hi; m++) {
      if (!isBlack(m)) continue;
      const y0 = yOf(m + 0.5);
      const y1 = yOf(m - 0.5);
      ctx.fillStyle = sounding.has(m) ? p.target : p.keyBlack;
      ctx.beginPath();
      ctx.roundRect(0, y0 + 0.5, BW, y1 - y0 - 1, [0, 2, 2, 0]);
      ctx.fill();
    }
    // The key being sung: outlined in the deviation colour.
    if (sung !== null) {
      const y0 = yOf(sung + 0.5);
      const y1 = yOf(sung - 0.5);
      const w = isBlack(sung) ? BW : KW;
      ctx.strokeStyle = sungColour;
      ctx.lineWidth = 2;
      ctx.strokeRect(1, y0 + 1, w - 2, y1 - y0 - 2);
    }
    // Edge between the keyboard and the highway.
    ctx.fillStyle = p.lineStrong;
    ctx.fillRect(KW, yTop, 1, yBottom - yTop);
    ctx.restore();
  }

  /** Deviation in cents from the nearest target pitch of the note sounding at t. */
  private deviation(t: number, midi: number, notes: readonly Note[]): number | null {
    let best: number | null = null;
    for (const n of notes) {
      if (n.startSeconds - 0.15 > t) break;
      if (n.endSeconds + 0.1 < t) continue;
      for (const p of n.pitches) {
        const d = (midi - p) * 100;
        if (best === null || Math.abs(d) < Math.abs(best)) best = d;
      }
    }
    return best;
  }

  private drawTrace(
    trace: readonly TracePoint[],
    s: HighwayState,
    xOf: (t: number) => number,
    yOf: (m: number) => number,
    dashed: boolean,
  ): void {
    if (!trace.length) return;
    const ctx = this.ctx;
    const p = this.palette;
    const tMin = s.now - (this.w * s.playheadX) / s.pxPerSecond - 0.1;
    const tMax = dashed ? Infinity : s.now + (this.w * (1 - s.playheadX)) / s.pxPerSecond;
    const first = lowerBound(trace, tMin);
    // Centre (perceived) pitch needs half a window of context on each side.
    const win = CENTRE_WINDOW_S * (s.timeScale ?? 1);
    const from = lowerBound(trace, tMin - win);
    const to = Math.min(trace.length, lowerBound(trace, tMax + win));
    const centre = centrePitches(trace, from, to, win);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // 1. Raw curve: thin, exact, neutral (shows vibrato and scoops as sung).
    if (!dashed) {
      ctx.strokeStyle = p.text;
      ctx.lineWidth = 1.25;
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      let have = false;
      let prevX = 0;
      let prevMidi = 0;
      for (let i = first; i < to; i++) {
        const f = trace[i]!;
        if (f.t > tMax) break;
        if (!isVoicedFrame(f)) {
          have = false;
          continue;
        }
        const x = xOf(f.t);
        const y = yOf(f.midi);
        // A jump of more than a minor third between two frames is a detection flip (octave,
        // harmonic), not a glide: start a new stroke instead of drawing a vertical line.
        if (have && x - prevX < 30 && Math.abs(f.midi - prevMidi) <= MAX_DRAWN_JUMP)
          ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
        prevX = x;
        prevMidi = f.midi;
        have = true;
      }
      ctx.stroke();
    }

    // 2. Perceived pitch ribbon: vibrato averaged out; colour and thickness from it.
    let prevX = 0;
    let prevY = 0;
    let prevC = 0;
    let have = false;
    for (let i = first; i < to; i++) {
      const f = trace[i]!;
      if (f.t > tMax) break;
      const c = centre[i - from]!;
      if (Number.isNaN(c)) {
        have = false;
        continue;
      }
      const x = xOf(f.t);
      const y = yOf(c);
      const jump = Math.abs(c - prevC) > MAX_DRAWN_JUMP;
      prevC = c;
      if (have && x - prevX < 30 && !jump) {
        const dev = this.deviation(f.t, c, s.notes);
        ctx.globalAlpha = dashed ? 0.5 : Math.max(0.25, Math.min(0.9, f.conf));
        ctx.strokeStyle =
          dev === null
            ? p.text
            : Math.abs(dev) <= s.toleranceCents
              ? p.ok
              : dev > 0
                ? p.sharp
                : p.flat;
        ctx.lineWidth = dashed ? 2 : Math.max(2, Math.min(10, (f.db + 60) / 5));
        if (dashed) ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(prevX, prevY);
        ctx.lineTo(x, y);
        ctx.stroke();
        if (dashed) ctx.setLineDash([]);
      }
      prevX = x;
      prevY = y;
      have = true;
    }
    ctx.globalAlpha = 1;
  }

  private drawMarker(
    m: NoteMarker,
    xa: number,
    xb: number,
    y: number,
    bh: number,
    n: Note,
    s: HighwayState,
    xOf: (t: number) => number,
  ): void {
    const ctx = this.ctx;
    const p = this.palette;
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.font = "bold 11px system-ui, sans-serif";
    ctx.textBaseline = "bottom";
    const icon =
      m.status === "ok"
        ? "✓"
        : m.status === "toWork"
          ? "!"
          : m.status === "missed"
            ? "∅"
            : m.status === "uncertain"
              ? "?"
              : "·";
    ctx.fillStyle = m.status === "ok" ? p.ok : m.status === "toWork" ? p.warn : p.textDim;
    ctx.fillText(icon, xb - 8, y - bh / 2 - 1);
    if (m.attack === "below" || m.attack === "above") {
      ctx.fillStyle = m.attack === "below" ? p.flat : p.sharp;
      ctx.fillText(m.attack === "below" ? "↗" : "↘", xa - 2, y - bh / 2 - 1);
    }
    if (m.convergedAt !== null && m.convergedAt < n.endSeconds) {
      const x = xOf(m.convergedAt);
      if (x > xa && x < xb) {
        ctx.strokeStyle = p.ok;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x, y - bh / 2 - 3);
        ctx.lineTo(x, y + bh / 2 + 3);
        ctx.stroke();
      }
    }
    void s;
    ctx.restore();
  }
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}
