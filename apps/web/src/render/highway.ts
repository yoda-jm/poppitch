/**
 * Note highway (specs/05-visual-design.md): horizontal scrolling targets with a fixed
 * playhead, eased automatic vertical zoom, glowing note bars and the live voice wave.
 * Plain Canvas 2D, allocation-light, DPR aware.
 */
import type { MeasureOccurrence, Note } from "@poppitch/schema";
import {
  CENTRE_WINDOW_S,
  centreAtEnd,
  centrePitches,
  isVoicedFrame,
  midiName,
} from "@poppitch/core";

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
  /** Live or recorded voice trace, in performance time, ascending. */
  trace: readonly TracePoint[];
  /** Second trace for comparisons (drawn dashed). */
  traceB?: readonly TracePoint[];
  toleranceCents: number;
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
  };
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
  /** Note ids under pointer positions for hit testing (review mode). */
  private hits: { id: string; x0: number; x1: number; y0: number; y1: number }[] = [];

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
    const top = 26;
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

    // --- Semitone grid ---
    ctx.font = "10px system-ui, sans-serif";
    ctx.textBaseline = "middle";
    for (let m = Math.ceil(this.lo); m <= Math.floor(this.hi); m++) {
      const y = yOf(m);
      const strong = m % 12 === 0 || (s.tonic !== null && (m - s.tonic) % 12 === 0);
      ctx.strokeStyle = strong ? p.lineStrong : p.line;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, Math.round(y) + 0.5);
      ctx.lineTo(W, Math.round(y) + 0.5);
      ctx.stroke();
      if (strong && sh > 7) {
        ctx.fillStyle = p.textDim;
        ctx.fillText(midiName(m), 4, y - 6);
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
    const tipMidi = last ? centreAtEnd(s.trace) : NaN;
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
    const from = lowerBound(trace, tMin - CENTRE_WINDOW_S);
    const to = Math.min(trace.length, lowerBound(trace, tMax + CENTRE_WINDOW_S));
    const centre = centrePitches(trace, from, to);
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
      for (let i = first; i < to; i++) {
        const f = trace[i]!;
        if (f.t > tMax) break;
        if (!isVoicedFrame(f)) {
          have = false;
          continue;
        }
        const x = xOf(f.t);
        const y = yOf(f.midi);
        if (have && x - prevX < 30) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
        prevX = x;
        have = true;
      }
      ctx.stroke();
    }

    // 2. Perceived pitch ribbon: vibrato averaged out; colour and thickness from it.
    let prevX = 0;
    let prevY = 0;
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
      if (have && x - prevX < 30) {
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
