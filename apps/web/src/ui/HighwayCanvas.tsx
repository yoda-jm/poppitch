import { useEffect, useRef } from "react";
import { Highway, type HighwayState } from "../render/highway";

interface Props {
  /** Called every animation frame to get the state to draw. */
  getState: () => HighwayState | null;
  onTapNote?: (noteId: string | null) => void;
  /** Scrub: called with a time delta (seconds) while dragging horizontally. */
  onScrub?: (deltaSeconds: number) => void;
  className?: string;
  ariaLabel: string;
}

export function HighwayCanvas({ getState, onTapNote, onScrub, className, ariaLabel }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const hw = useRef<Highway | null>(null);
  const stateRef = useRef(getState);
  stateRef.current = getState;
  const tapRef = useRef(onTapNote);
  tapRef.current = onTapNote;
  const scrubRef = useRef(onScrub);
  scrubRef.current = onScrub;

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
      down = { x: e.offsetX, y: e.offsetY, moved: false, lastX: e.offsetX };
      canvas.setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      if (!down) return;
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
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      mq.removeEventListener("change", onTheme);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
    };
  }, []);

  return <canvas ref={ref} className={className} role="img" aria-label={ariaLabel} />;
}
