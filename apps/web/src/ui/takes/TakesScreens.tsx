import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Note, PartTimeline } from "@poppitch/schema";
import { contextTimeAt, thresholdsFor, type Strictness } from "@poppitch/core";
import { fetchManifest, fetchPartTimeline } from "../../audio/loader";
import { resumeAudio } from "../../audio/context";
import { href, navigate } from "../../app/router";
import { num, t } from "../../i18n/i18n";
import type { HighwayState, TracePoint } from "../../render/highway";
import {
  deleteTake,
  download,
  exportTakes,
  sendTakes,
  takeToleranceCents,
  expandAudio,
  getTake,
  importTakes,
  listTakes,
  type TakeRecord,
} from "../../storage/takes";
import { HighwayCanvas } from "../HighwayCanvas";
import { ReportView } from "../ReportView";
import { toleranceLabel } from "../wording";

function traceOf(take: TakeRecord, i = take.segments.length - 1): TracePoint[] {
  const s = take.segments[i];
  if (!s) return [];
  const out: TracePoint[] = [];
  for (let k = 0; k < s.trace.t.length; k++)
    out.push({
      t: s.trace.t[k]!,
      midi: s.trace.midi[k]!,
      conf: s.trace.conf[k]!,
      db: s.trace.db[k]!,
    });
  return out;
}

export function TakesScreen() {
  const [takes, setTakes] = useState<TakeRecord[] | null>(null);
  const [sel, setSel] = useState<string[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [sending, setSending] = useState<"form" | "busy" | null>(null);
  const [comment, setComment] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const reload = () => void listTakes().then(setTakes);
  useEffect(reload, []);
  if (!takes) return <div className="screen center">{t("common.loading")}</div>;
  const toggle = (id: string) =>
    setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id].slice(-2)));
  const a = takes.find((x) => x.id === sel[0]);
  const b = takes.find((x) => x.id === sel[1]);
  const comparable = a && b && a.songId === b.songId && a.partId === b.partId;
  return (
    <div className="screen">
      <h1>{t("takes.title")}</h1>
      {takes.length === 0 && <p className="muted">{t("takes.empty")}</p>}
      <div className="row wrap">
        {sel.length === 2 && (
          <button
            className="btn accent"
            disabled={!comparable}
            onClick={() => navigate({ name: "compare", a: sel[0]!, b: sel[1]! })}
          >
            {t("takes.compare")}
          </button>
        )}
        {sel.length === 2 && !comparable && (
          <span className="small muted">{t("takes.compareSameSong")}</span>
        )}
        {takes.length > 0 && (
          <button
            className="btn ghost"
            onClick={() =>
              download(
                exportTakes(sel.length ? takes.filter((x) => sel.includes(x.id)) : takes),
                "poppitch-prises.zip",
                "application/zip",
              )
            }
          >
            {sel.length ? t("takes.exportSelected") : t("takes.exportAll")}
          </button>
        )}
        {takes.length > 0 && (
          <button className="btn ghost" onClick={() => setSending("form")}>
            {sel.length ? t("takes.sendSelected") : t("takes.sendAll")}
          </button>
        )}
        <button className="btn ghost" onClick={() => file.current?.click()}>
          {t("takes.import")}
        </button>
        <input
          ref={file}
          type="file"
          accept=".zip,application/zip"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            const n = await importTakes(new Uint8Array(await f.arrayBuffer()));
            setMsg(t("takes.imported", { n }));
            reload();
          }}
        />
      </div>
      {sending && (
        <div className="card send-card">
          <p>
            {t("takes.sendExplain", {
              n: sel.length || takes.length,
            })}
          </p>
          {!(sel.length ? takes.filter((x) => sel.includes(x.id)) : takes).some((x) => x.audio) && (
            <p className="small muted">{t("takes.sendNoAudio")}</p>
          )}
          <label className="stack">
            {t("takes.sendComment")}
            <textarea
              rows={3}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder={t("takes.sendCommentPlaceholder")}
            />
          </label>
          <div className="row wrap">
            <button
              className="btn accent"
              disabled={sending === "busy"}
              onClick={() => {
                setSending("busy");
                const list = sel.length ? takes.filter((x) => sel.includes(x.id)) : takes;
                sendTakes(list, comment.trim())
                  .then(() => {
                    setMsg(t("takes.sent", { n: list.length }));
                    setComment("");
                    setSending(null);
                  })
                  .catch((e: unknown) => {
                    setMsg(
                      t("takes.sendFailed", { error: e instanceof Error ? e.message : String(e) }),
                    );
                    setSending("form");
                  });
              }}
            >
              {sending === "busy" ? t("takes.sending") : t("takes.send")}
            </button>
            <button
              className="btn ghost"
              disabled={sending === "busy"}
              onClick={() => setSending(null)}
            >
              {t("common.cancel")}
            </button>
          </div>
        </div>
      )}
      {msg && <p role="status">{msg}</p>}
      <ul className="take-list">
        {takes.map((x) => {
          const seg = x.segments[x.segments.length - 1];
          const s = seg?.report.summary;
          return (
            <li key={x.id} className="card take">
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={sel.includes(x.id)}
                  onChange={() => toggle(x.id)}
                  aria-label={t("takes.select")}
                />
              </label>
              <a href={href({ name: "take", takeId: x.id })} className="take-main">
                <strong>{x.songTitle}</strong> · {x.partLabel}
                <span className="muted small">
                  {" "}
                  · {t("takes.measures", { r: x.range.label })} ·{" "}
                  {new Date(x.createdAt).toLocaleString("fr-FR")}
                </span>
                {s && (
                  <span className="small">
                    {" "}
                    ·{" "}
                    {s.showAggregate && s.okShare !== null
                      ? t("takes.okShare", { pct: num(s.okShare * 100) })
                      : t("takes.lowCoverage")}
                  </span>
                )}
                {x.audio && <span className="small muted"> · {t("takes.withAudio")}</span>}
              </a>
              <button
                className="btn small ghost"
                aria-label={t("common.delete")}
                onClick={() => void deleteTake(x.id).then(reload)}
              >
                ✕
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function useTakeContext(take: TakeRecord | null) {
  const [timeline, setTimeline] = useState<PartTimeline | null>(null);
  const [measures, setMeasures] = useState<Awaited<ReturnType<typeof fetchManifest>>["measures"]>(
    [],
  );
  const [tempoMap, setTempoMap] = useState<{ seconds: number; bpm: number }[]>([]);
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!take) return;
    fetchManifest(take.songId)
      .then(async (m) => {
        setChanged(m.contentHash !== take.contentHash);
        setMeasures(m.measures);
        setTempoMap(m.tempoMap);
        setTimeline(await fetchPartTimeline(m, take.partId));
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [take]);
  return { timeline, measures, tempoMap, changed, error };
}

export function TakeScreen({ takeId }: { takeId: string }) {
  const [take, setTake] = useState<TakeRecord | null>(null);
  const [segIdx, setSegIdx] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  useEffect(() => {
    void getTake(takeId).then((x) => {
      setTake(x);
      if (x) {
        setSegIdx(x.segments.length - 1);
        setNow(x.range.from);
      }
    });
  }, [takeId]);
  const { timeline, measures, tempoMap, changed, error } = useTakeContext(take);
  const trace = useMemo(() => (take ? traceOf(take, segIdx) : []), [take, segIdx]);
  const seg = take?.segments[segIdx];
  const getState = useCallback((): HighwayState | null => {
    if (!take || !timeline || !seg) return null;
    return {
      now,
      notes: timeline.notes,
      measures,
      marks: timeline.marks,
      tempoMap,
      trace,
      toleranceCents: thresholdsFor(take.strictness as Strictness, takeToleranceCents(take))
        .sustainAcceptableCents,
      loop: { a: take.range.from, b: take.range.to },
      lit: new Map(),
      markers: new Map(
        seg.report.notes.map((r) => [
          r.noteId,
          {
            noteId: r.noteId,
            status: r.status,
            attack: r.attackDirection,
            convergedAt:
              r.converged && r.onsetSeconds !== null && r.convergenceMs !== null
                ? r.onsetSeconds + (r.convergenceMs / 1000) * (seg.rate ?? 1)
                : null,
          },
        ]),
      ),
      selectedNoteId: selected,
      showTargets: true,
      showLyrics: true,
      showCents: false,
      reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      pxPerSecond: 110,
      playheadX: 0.3,
      tonic: null,
      countIn: null,
    };
  }, [take, timeline, seg, now, measures, trace, selected, tempoMap]);

  if (!take) return <div className="screen center">{t("common.loading")}</div>;
  if (error)
    return (
      <div className="screen">
        <p className="banner error">{error}</p>
      </div>
    );
  if (!timeline || !seg) return <div className="screen center">{t("common.loading")}</div>;
  const notes: Note[] = timeline.notes;
  return (
    <div className="screen take-screen">
      <h1>
        {take.songTitle} · {take.partLabel}
      </h1>
      <p className="muted small">
        {new Date(take.createdAt).toLocaleString("fr-FR")} ·{" "}
        {t("takes.measures", { r: take.range.label })} · {t(`settings.${take.strictness}`)}
        {takeToleranceCents(take) !== undefined &&
          ` · ${toleranceLabel(takeToleranceCents(take)!)}`}
      </p>
      {changed && <p className="banner">{t("takes.scoreChanged")}</p>}
      <div className="highway-wrap review">
        <HighwayCanvas
          className="highway"
          getState={getState}
          ariaLabel={t("practice.highwayLabel")}
          onTapNote={setSelected}
          onScrub={(d) => setNow((x) => x + d)}
        />
      </div>
      {take.segments.length > 1 && (
        <div className="row wrap">
          {take.segments.map((s, i) => (
            <button
              key={s.segmentId}
              className={`chip${i === segIdx ? " selected" : ""}`}
              onClick={() => setSegIdx(i)}
            >
              {t("practice.pass", { n: i + 1 })}
            </button>
          ))}
        </div>
      )}
      <ReportView
        report={seg.report}
        notes={notes}
        selectedNoteId={selected}
        onSelectNote={(id) => {
          setSelected(id);
          const n = notes.find((x) => x.id === id);
          if (n) setNow(Math.max(0, n.startSeconds - 1));
        }}
        onReplay={take.audio ? (a, b) => void replayStoredVoice(take, a, b) : undefined}
      />
      <div className="row">
        <a
          className="btn"
          href={href({ name: "practice", songId: take.songId, partId: take.partId })}
        >
          {t("takes.practiceAgain")}
        </a>
        <button
          className="btn danger ghost"
          onClick={() => void deleteTake(take.id).then(() => navigate({ name: "takes" }))}
        >
          {t("common.delete")}
        </button>
      </div>
    </div>
  );
}

/** Replays a stored take's voice alone (accompaniment needs the package; voice is enough to listen back). */
async function replayStoredVoice(take: TakeRecord, from: number, to: number): Promise<void> {
  const a = take.audio;
  if (!a) return;
  const ctx = await resumeAudio();
  const pcm = expandAudio(a.pcm16);
  const buf = ctx.createBuffer(1, pcm.length, a.sampleRate);
  buf.copyToChannel(pcm as Float32Array<ArrayBuffer>, 0);
  let seg = a.segments[0];
  for (const s of a.segments) if (s.p0 <= from + 1e-6) seg = s;
  if (!seg) return;
  const cVoice = contextTimeAt(seg, from) + take.latencyMs / 1000;
  const offset = Math.max(0, cVoice - a.firstFrame / a.contextRate);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  src.start(ctx.currentTime + 0.05, offset, Math.max(0.1, to - from));
}

export function CompareScreen({ a, b }: { a: string; b: string }) {
  const [ta, setTa] = useState<TakeRecord | null>(null);
  const [tb, setTb] = useState<TakeRecord | null>(null);
  const [now, setNow] = useState(0);
  useEffect(() => {
    void Promise.all([getTake(a), getTake(b)]).then(([x, y]) => {
      // Older take first.
      if (x && y && x.createdAt > y.createdAt) {
        setTa(y);
        setTb(x);
      } else {
        setTa(x);
        setTb(y);
      }
      if (x) setNow(x.range.from);
    });
  }, [a, b]);
  const { timeline, measures, tempoMap } = useTakeContext(ta);
  const traceA = useMemo(() => (ta ? traceOf(ta) : []), [ta]);
  const traceB = useMemo(() => (tb ? traceOf(tb) : []), [tb]);
  const getState = useCallback((): HighwayState | null => {
    if (!timeline || !ta) return null;
    return {
      now,
      notes: timeline.notes,
      measures,
      marks: timeline.marks,
      tempoMap,
      trace: traceB,
      traceB: traceA,
      toleranceCents: thresholdsFor(ta.strictness as Strictness, takeToleranceCents(ta))
        .sustainAcceptableCents,
      loop: null,
      lit: new Map(),
      showTargets: true,
      showLyrics: true,
      showCents: false,
      reducedMotion: true,
      pxPerSecond: 110,
      playheadX: 0.3,
      tonic: null,
      countIn: null,
    };
  }, [timeline, ta, now, measures, traceA, traceB, tempoMap]);
  if (!ta || !tb || !timeline) return <div className="screen center">{t("common.loading")}</div>;
  const ra = ta.segments[ta.segments.length - 1]!.report;
  const rb = tb.segments[tb.segments.length - 1]!.report;
  const byA = new Map(ra.notes.map((r) => [r.noteId, r]));
  const rows = rb.notes
    .map((r) => ({ b: r, a: byA.get(r.noteId), n: timeline.notes.find((x) => x.id === r.noteId) }))
    .filter(
      (x) => x.a && x.n && x.a.sustainMedianCents !== null && x.b.sustainMedianCents !== null,
    );
  const better = rows.filter(
    (x) => Math.abs(x.b.sustainMedianCents!) + 5 < Math.abs(x.a!.sustainMedianCents!),
  ).length;
  const worse = rows.filter(
    (x) => Math.abs(x.b.sustainMedianCents!) > Math.abs(x.a!.sustainMedianCents!) + 5,
  ).length;
  return (
    <div className="screen">
      <h1>{t("compare.title")}</h1>
      <p className="muted small">
        {t("compare.legend", {
          a: new Date(ta.createdAt).toLocaleString("fr-FR"),
          b: new Date(tb.createdAt).toLocaleString("fr-FR"),
        })}
      </p>
      <div className="highway-wrap review">
        <HighwayCanvas
          className="highway"
          getState={getState}
          ariaLabel={t("practice.highwayLabel")}
          onScrub={(d) => setNow((x) => x + d)}
        />
      </div>
      <section className="card">
        <p>{t("compare.summary", { better, worse, same: rows.length - better - worse })}</p>
        <p className="small">
          {t("compare.okShare", {
            a: ra.summary.okShare !== null ? num(ra.summary.okShare * 100) : "—",
            b: rb.summary.okShare !== null ? num(rb.summary.okShare * 100) : "—",
          })}
        </p>
        <table className="diag">
          <thead>
            <tr>
              <th>{t("compare.note")}</th>
              <th>{t("compare.before")}</th>
              <th>{t("compare.after")}</th>
            </tr>
          </thead>
          <tbody>
            {rows
              .filter(
                (x) =>
                  Math.abs(Math.abs(x.b.sustainMedianCents!) - Math.abs(x.a!.sustainMedianCents!)) >
                  5,
              )
              .slice(0, 60)
              .map((x) => (
                <tr key={x.b.noteId}>
                  <td>
                    {t("report.noteTitle", { m: x.n!.measureNumber })} {x.n!.lyric?.text ?? ""}
                  </td>
                  <td>{num(x.a!.sustainMedianCents!)}</td>
                  <td>{num(x.b.sustainMedianCents!)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
