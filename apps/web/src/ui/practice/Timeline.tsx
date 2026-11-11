/**
 * Song overview strip under the highway: click or drag to move in the song, drag the A/B handles
 * to choose the practice passage, rehearsal marks as landmarks. The playhead follows playback.
 */
import { useEffect, useRef } from "react";
import type { MeasureOccurrence } from "@poppitch/schema";
import { t } from "../../i18n/i18n";

interface Props {
  measures: readonly MeasureOccurrence[];
  fromOcc: number;
  toOcc: number;
  loop: boolean;
  disabled: boolean;
  /** Current position (performance seconds), read every frame. */
  getNow: () => number;
  onSeek: (seconds: number) => void;
  onRange: (fromOcc: number, toOcc: number) => void;
}

export function Timeline({
  measures,
  fromOcc,
  toOcc,
  loop,
  disabled,
  getNow,
  onSeek,
  onRange,
}: Props) {
  const track = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const nowRef = useRef(getNow);
  nowRef.current = getNow;
  const end = measures[measures.length - 1]!.endSeconds;
  const pct = (s: number) => `${(Math.max(0, Math.min(end, s)) / end) * 100}%`;

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      if (head.current) head.current.style.left = pct(nowRef.current());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [end]);

  const secondsAt = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    return (Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * end) as number;
  };
  const occAt = (s: number) => {
    let i = 0;
    while (i + 1 < measures.length && measures[i + 1]!.startSeconds <= s) i++;
    return i;
  };

  const onTrackDown = (e: React.PointerEvent) => {
    if (disabled || (e.target as HTMLElement).closest(".tl-handle")) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    onSeek(secondsAt(e.clientX));
  };
  const onTrackMove = (e: React.PointerEvent) => {
    if (disabled || !(e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) return;
    onSeek(secondsAt(e.clientX));
  };

  const handle = (which: "a" | "b") => {
    const occ = which === "a" ? fromOcc : toOcc;
    const at = which === "a" ? measures[fromOcc]!.startSeconds : measures[toOcc]!.endSeconds;
    const set = (i: number) => {
      const j = Math.max(0, Math.min(measures.length - 1, i));
      if (which === "a") onRange(Math.min(j, toOcc), toOcc);
      else onRange(fromOcc, Math.max(j, fromOcc));
    };
    return (
      <button
        type="button"
        className={`tl-handle tl-${which}`}
        style={{ left: pct(at) }}
        role="slider"
        aria-label={t(which === "a" ? "practice.rangeStart" : "practice.rangeEnd")}
        aria-valuemin={1}
        aria-valuemax={measures.length}
        aria-valuenow={occ + 1}
        aria-valuetext={t("practice.measure", { n: measures[occ]!.number })}
        disabled={disabled}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowDown") set(occ - 1);
          else if (e.key === "ArrowRight" || e.key === "ArrowUp") set(occ + 1);
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
        onPointerDown={(e) => {
          if (disabled) return;
          e.stopPropagation();
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!(e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) return;
          const s = secondsAt(e.clientX);
          set(which === "a" ? occAt(s + 0.05) : occAt(Math.max(0, s - 0.05)));
        }}
      />
    );
  };

  const whole = fromOcc === 0 && toOcc === measures.length - 1;
  return (
    <div className="timeline">
      <div
        ref={track}
        className={`tl-track${disabled ? " disabled" : ""}`}
        onPointerDown={onTrackDown}
        onPointerMove={onTrackMove}
        aria-label={t("practice.timeline")}
      >
        {measures.map((x) =>
          x.rehearsalMark ? (
            <span key={x.occ} className="tl-mark" style={{ left: pct(x.startSeconds) }}>
              {x.rehearsalMark}
            </span>
          ) : null,
        )}
        <div
          className={`tl-range${loop ? " loop" : ""}${whole ? " whole" : ""}`}
          style={{
            left: pct(measures[fromOcc]!.startSeconds),
            width: `${((measures[toOcc]!.endSeconds - measures[fromOcc]!.startSeconds) / end) * 100}%`,
          }}
        />
        <div ref={head} className="tl-head" />
        {handle("a")}
        {handle("b")}
      </div>
    </div>
  );
}
