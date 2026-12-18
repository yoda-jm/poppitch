import { useMemo, useState } from "react";
import type { Note } from "@poppitch/schema";
import type { NoteResult, TakeReport } from "@poppitch/core";
import { approx, num, t } from "../i18n/i18n";
import { noteSentences, statusLabel } from "./wording";

interface Props {
  report: TakeReport;
  notes: readonly Note[];
  selectedNoteId: string | null;
  onSelectNote: (id: string | null) => void;
  onReplay?: (from: number, to: number) => void;
  onLoop?: (from: number, to: number) => void;
  /** Replay the whole take with the other parts. */
  onReplayAll?: () => void;
  /** Work on a weak passage: loop it, slowed then speeding up. */
  onWork?: (from: number, to: number, okShare: number) => void;
  /** Playback speed the take was sung at (1 = as written). */
  rate?: number;
  /** Speeds the replays can use (the voice is stretched when it differs from `rate`). */
  replaySpeeds?: readonly number[];
  /** Chosen replay speed; null = as sung. */
  replayRate?: number | null;
  onReplayRate?: (rate: number | null) => void;
}

export interface WeakPassage {
  phraseId: string;
  from: number;
  to: number;
  okShare: number;
  toWork: number;
}

/**
 * The passages to work on first: phrases with at least two evaluable notes that are not
 * mostly in tune, weakest first (lowest share in tune, then most notes to work on).
 */
export function weakPassages(report: TakeReport, notes: readonly Note[], max = 3): WeakPassage[] {
  const byId = new Map(notes.map((n) => [n.id, n]));
  const resById = new Map(report.notes.map((r) => [r.noteId, r]));
  const out: WeakPassage[] = [];
  for (const p of report.phrases) {
    if (p.okShare === null || p.evaluable < 2) continue;
    const toWork = p.noteIds.filter((id) => {
      const st = resById.get(id)?.status;
      return st === "toWork" || st === "missed";
    }).length;
    if (p.okShare >= 0.75 && toWork === 0) continue;
    const first = byId.get(p.noteIds[0]!);
    const last = byId.get(p.noteIds[p.noteIds.length - 1]!);
    if (!first || !last) continue;
    out.push({
      phraseId: p.id,
      from: first.startSeconds,
      to: last.endSeconds,
      okShare: p.okShare,
      toWork,
    });
  }
  out.sort((a, b) => a.okShare - b.okShare || b.toWork - a.toWork);
  return out.slice(0, max);
}

const STATUS_ICON: Record<NoteResult["status"], string> = {
  ok: "✓",
  note: "·",
  toWork: "!",
  uncertain: "?",
  missed: "∅",
};

export function ReportView({
  report,
  notes,
  selectedNoteId,
  onSelectNote,
  onReplay,
  onLoop,
  onReplayAll,
  onWork,
  rate = 1,
  replaySpeeds,
  replayRate = null,
  onReplayRate,
}: Props) {
  const [onlyToWork, setOnlyToWork] = useState(false);
  const byId = useMemo(() => new Map(notes.map((n) => [n.id, n])), [notes]);
  const resById = useMemo(() => new Map(report.notes.map((r) => [r.noteId, r])), [report]);
  const s = report.summary;
  const rhythm = !!s.rhythm;
  const selected = selectedNoteId ? resById.get(selectedNoteId) : undefined;
  const selectedNote = selectedNoteId ? byId.get(selectedNoteId) : undefined;
  const weak = useMemo(() => weakPassages(report, notes), [report, notes]);
  const phraseLyric = (ids: readonly string[]) =>
    ids
      .map((id) => byId.get(id)?.lyric)
      .filter((l) => !!l)
      .map((l) => l!.text + (l!.syllabic === "begin" || l!.syllabic === "middle" ? "" : " "))
      .join("")
      .trim();

  return (
    <div className="report">
      <section className="card summary" aria-labelledby="sum-title">
        <h2 id="sum-title">{t("report.summary")}</h2>
        <p className="coverage">
          {t("report.coverage", {
            n: s.evaluable,
            total: s.notes,
            pct: num(s.evaluableShare * 100),
          })}
        </p>
        {s.showAggregate && s.okShare !== null ? (
          <div className="stats">
            <div className="stat">
              <span className="stat-value">{num(s.okShare * 100)}%</span>
              <span className="stat-label">
                {t(rhythm ? "report.rhythmOkShare" : "report.okShare")}
              </span>
            </div>
            {rhythm && s.onsetSpreadMs !== null && (
              <div className="stat">
                <span className="stat-value">{`±${approx(s.onsetSpreadMs, 5)}`}</span>
                <span className="stat-label">{t("report.rhythmSpread")}</span>
              </div>
            )}
            {s.medianAbsSustainCents !== null && (
              <div className="stat">
                <span className="stat-value">{approx(s.medianAbsSustainCents, 1)}</span>
                <span className="stat-label">{t("report.medianAbsCents")}</span>
              </div>
            )}
            {s.medianSustainCents !== null && Math.abs(s.medianSustainCents) >= 8 && (
              <div className="stat">
                <span className="stat-value">
                  {s.medianSustainCents > 0 ? "+" : "−"}
                  {approx(Math.abs(s.medianSustainCents), 1)}
                </span>
                <span className="stat-label">
                  {t(s.medianSustainCents > 0 ? "report.tendencySharp" : "report.tendencyFlat")}
                </span>
              </div>
            )}
            {s.calibrated && s.onsetMedianMs !== null && (
              <div className="stat">
                <span className="stat-value">
                  {s.onsetMedianMs > 0 ? "+" : "−"}
                  {approx(Math.abs(s.onsetMedianMs), 10)}
                </span>
                <span className="stat-label">{t("report.onsetMedian")}</span>
              </div>
            )}
          </div>
        ) : (
          <p className="muted">{t("report.notEnough")}</p>
        )}
        {s.bands && s.bands.inTune + s.bands.acceptable + s.bands.toFix + s.bands.off > 0 && (
          <>
            <p className="bands">{t("report.bands", s.bands)}</p>
            <p className="small muted">
              {t("report.bandsHelp", {
                inTune: Math.round(report.thresholds.sustainInTuneCents),
                acceptable: Math.round(report.thresholds.sustainAcceptableCents),
                toFix: Math.round(report.thresholds.sustainClearCents),
              })}
            </p>
          </>
        )}
        <p className="counts">
          {t(rhythm ? "report.rhythmCounts" : "report.counts", {
            ok: s.ok,
            note: s.note,
            toWork: s.toWork,
            uncertain: s.uncertain,
            missed: s.missed,
          })}
        </p>
        {!s.calibrated && (
          <p className="muted">
            {t(rhythm ? "report.rhythmRelative" : "report.timingNotCalibrated")}
          </p>
        )}
        {s.calibrated && s.entryMedianMs !== null && Math.abs(s.entryMedianMs) >= 40 && (
          <p>
            {t(s.entryMedianMs < 0 ? "report.entriesEarly" : "report.entriesLate", {
              ms: approx(Math.abs(s.entryMedianMs), 10),
            })}
          </p>
        )}
        {report.extras.length > 0 && <p>{t("report.extras", { n: report.extras.length })}</p>}
        {rate < 1 && <p className="muted small">{t("report.sungAt", { pct: num(rate * 100) })}</p>}
        <div className="row wrap">
          {onReplayAll && (
            <button className="btn" onClick={onReplayAll}>
              ▶ {t("report.replayAll")}
            </button>
          )}
          {onReplayRate && replaySpeeds && replaySpeeds.length > 1 && (
            <label className="replay-speed small">
              {t("report.replaySpeed")}{" "}
              <select
                value={replayRate === null ? "" : String(replayRate)}
                onChange={(e) =>
                  onReplayRate(e.target.value === "" ? null : Number(e.target.value))
                }
              >
                <option value="">{t("report.replayAsSung", { pct: num(rate * 100) })}</option>
                {replaySpeeds
                  .filter((r) => Math.abs(r - rate) > 1e-6)
                  .map((r) => (
                    <option key={r} value={String(r)}>
                      {t("practice.speedPct", { pct: num(r * 100) })}
                    </option>
                  ))}
              </select>
            </label>
          )}
        </div>
        {replayRate !== null && Math.abs(replayRate - rate) > 1e-6 && (
          <p className="muted small">{t("report.replayStretched")}</p>
        )}
      </section>

      {onWork && weak.length > 0 && (
        <section className="card priorities" aria-labelledby="prio-title">
          <h2 id="prio-title">{t("report.priorities")}</h2>
          <p className="small muted">
            {t(rhythm ? "report.rhythmPrioritiesHelp" : "report.prioritiesHelp")}
          </p>
          <ol className="plain">
            {weak.map((w) => {
              const ph = report.phrases.find((p) => p.id === w.phraseId)!;
              const first = byId.get(ph.noteIds[0]!);
              const last = byId.get(ph.noteIds[ph.noteIds.length - 1]!);
              return (
                <li key={w.phraseId} className="row spread wrap">
                  <span>
                    <span className="muted small">
                      {t("report.measures", {
                        a: first?.measureNumber ?? "",
                        b: last?.measureNumber ?? "",
                      })}
                    </span>{" "}
                    <span className="phrase-lyric">{phraseLyric(ph.noteIds) || "—"}</span>{" "}
                    <span className="small">
                      {t(rhythm ? "report.rhythmPhraseOk" : "report.phraseOk", {
                        pct: num(w.okShare * 100),
                      })}
                    </span>
                  </span>
                  <button
                    className="btn small accent"
                    onClick={() => onWork(w.from, w.to, w.okShare)}
                  >
                    {t("report.workOnIt")}
                  </button>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {selected && selectedNote && (
        <section className="card note-detail" aria-live="polite">
          <h3>
            {t("report.noteTitle", { m: selectedNote.measureNumber })}
            {selectedNote.lyric ? ` · « ${selectedNote.lyric.text} »` : ""}
            <span className={`badge st-${selected.status}`}>{statusLabel(selected.status)}</span>
          </h3>
          <ul>
            {noteSentences(selected, s.calibrated || rhythm).map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ul>
          <p className="muted small">
            {t("report.measuredWindow", {
              from: num(selected.window.fromSeconds, 2),
              to: num(selected.window.toSeconds, 2),
              res: num(selected.resolutionMs, 0),
              cov: num(selected.coverage * 100),
            })}
          </p>
          <div className="row">
            {onReplay && (
              <button
                className="btn"
                onClick={() =>
                  onReplay(selectedNote.startSeconds - 1, selectedNote.endSeconds + 0.5)
                }
              >
                {t("report.replay")}
              </button>
            )}
            <button className="btn ghost" onClick={() => onSelectNote(null)}>
              {t("common.close")}
            </button>
          </div>
        </section>
      )}

      <section className="card">
        <div className="row spread">
          <h2>{t("report.phrases")}</h2>
          <label className="toggle">
            <input
              type="checkbox"
              checked={onlyToWork}
              onChange={(e) => setOnlyToWork(e.target.checked)}
            />
            {t("report.onlyToWork")}
          </label>
        </div>
        <ol className="phrases">
          {report.phrases.map((p) => {
            const rs = p.noteIds.map((id) => resById.get(id)).filter((x): x is NoteResult => !!x);
            if (onlyToWork && !rs.some((r) => r.status === "toWork" || r.status === "missed"))
              return null;
            const first = byId.get(p.noteIds[0]!);
            const last = byId.get(p.noteIds[p.noteIds.length - 1]!);
            const lyric = phraseLyric(p.noteIds);
            return (
              <li key={p.id} className="phrase">
                <div className="phrase-head">
                  <span className="muted small">
                    {t("report.measures", {
                      a: first?.measureNumber ?? "",
                      b: last?.measureNumber ?? "",
                    })}
                  </span>
                  <span className="phrase-lyric">{lyric || "—"}</span>
                  {p.okShare !== null && (
                    <span className="small">
                      {t(rhythm ? "report.rhythmPhraseOk" : "report.phraseOk", {
                        pct: num(p.okShare * 100),
                      })}
                    </span>
                  )}
                  {p.timingTrendMsPerS !== null && Math.abs(p.timingTrendMsPerS) > 30 && (
                    <span className="small">
                      {t(p.timingTrendMsPerS < 0 ? "report.rushing" : "report.dragging")}
                    </span>
                  )}
                </div>
                <div className="note-chips">
                  {rs.map((r) => {
                    const n = byId.get(r.noteId);
                    return (
                      <button
                        key={r.noteId}
                        className={`chip st-${r.status}${selectedNoteId === r.noteId ? " selected" : ""}`}
                        onClick={() => onSelectNote(r.noteId)}
                        aria-label={`${n?.lyric?.text ?? ""} ${statusLabel(r.status)}`}
                      >
                        <span aria-hidden="true">{STATUS_ICON[r.status]}</span>{" "}
                        {n?.lyric?.text ?? "♪"}
                      </button>
                    );
                  })}
                </div>
                {(onReplay || onLoop) && first && last && (
                  <div className="row">
                    {onReplay && (
                      <button
                        className="btn small"
                        onClick={() => onReplay(first.startSeconds - 0.5, last.endSeconds + 0.5)}
                      >
                        {t("report.replay")}
                      </button>
                    )}
                    {onLoop && (
                      <button
                        className="btn small ghost"
                        onClick={() => onLoop(first.startSeconds, last.endSeconds)}
                      >
                        {t("report.loopHere")}
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}
