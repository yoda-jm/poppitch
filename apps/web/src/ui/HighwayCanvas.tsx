import { useEffect, useRef } from "react";
import { Highway, type HighwayState } from "../render/highway";

interface Props {
  /** Called every animation frame to get the state to draw. */
  getState: () => HighwayState | null;
  onTapNote?: (noteId: string | null) => void;
  /** A key of the keyboard (left edge) was clicked: its MIDI number. */
  onKey?: (midi: number) => void;
  /** Scrub: called with a time delta (seconds) while dragging horizontally. */
  onScrub?: (deltaSeconds: number) => void;
  className?: string;
  ariaLabel: string;
}

export function HighwayCanvas({
  getState,
  onTapNote,
  onKey,
  onScrub,
  className,
  ariaLabel,
}: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const hw = useRef<Highway | null>(null);
  const stateRef = useRef(getState);
  stateRef.current = getState;
  const tapRef = useRef(onTapNote);
  tapRef.current = onTapNote;
  const scrubRef = useRef(onScrub);
  scrubRef.current = onScrub;
  const keyRef = useRef(onKey);
  keyRef.current = onKey;

  useEffect(() => {
    const canvas = ref.current!;
    const h = new Highway(canvas);
    hw.current = h;
    let fitted = false;
    let raf = 0;
    const loop = () => {
      const s = stateRef.current();
      if (s) {
        if (!fitted && s.notes.length) {
          h.fitRange(s.notes.filter((n) => n.endSeconds > s.now - 1 && n.startSeconds < s.now + 6));
          fitted = true;
        }
        h.draw(s);
      }
      raf = requestAnimationFrame(loop);
    };
    const ro = new ResizeObserver(() => h.resize());
    ro.observe(canvas);
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onTheme = () => h.refreshTheme();
    mq.addEventListener("change", onTheme);
    raf = requestAnimationFrame(loop);
    // Pointer: tap selects a note, horizontal drag scrubs.
    let down: { x: number; y: number; moved: boolean; lastX: number } | null = null;
    const onDown = (e: PointerEvent) => {
      const key = keyRef.current ? h.keyAt(e.offsetX, e.offsetY) : null;
      if (key !== null) {
        h.press(key);
        keyRef.current!(key);
        return;
      }
      down = { x: e.offsetX, y: e.offsetY, moved: false, lastX: e.offsetX };
      canvas.setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      if (!down) {
        canvas.style.cursor =
          keyRef.current && h.keyAt(e.offsetX, e.offsetY) !== null ? "pointer" : "";
        return;
      }
      if (Math.abs(e.offsetX - down.x) > 6) down.moved = true;
      const s = stateRef.current();
      if (down.moved && s && scrubRef.current) {
        scrubRef.current(-(e.offsetX - down.lastX) / s.pxPerSecond);
        down.lastX = e.offsetX;
      }
    };
    const onUp = (e: PointerEvent) => {
      if (down && !down.moved && tapRef.current) tapRef.current(h.hitTest(e.offsetX, e.offsetY));
      down = null;
    };
    // Wheel / trackpad (incl. horizontal swipes on a Mac mouse or trackpad): move in the song.
    const onWheel = (e: WheelEvent) => {
      const s = stateRef.current();
      if (!s || !scrubRef.current) return;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientWidth : 1;
      const d = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * unit;
      if (!d) return;
      e.preventDefault();
      scrubRef.current(d / s.pxPerSecond);
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      mq.removeEventListener("change", onTheme);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
    };
  }, []);

  return <canvas ref={ref} className={className} role="img" aria-label={ariaLabel} />;
}
