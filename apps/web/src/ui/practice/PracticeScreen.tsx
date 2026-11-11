import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { midiName, thresholdsFor } from "@poppitch/core";
import { loadSong, type LoadedSong } from "../../audio/loader";
import { href } from "../../app/router";
import { getSettings, updateSettings, useSettings } from "../../app/settings";
import { approx, num, t } from "../../i18n/i18n";
import type { HighwayState, NoteMarker } from "../../render/highway";
import { compactAudio, newTakeId, saveTake, sendTakes, type TakeRecord } from "../../storage/takes";
import { HighwayCanvas } from "../HighwayCanvas";
import { ReportView } from "../ReportView";
import { PracticeController, passRates, type Snapshot } from "./controller";

interface Props {
  songId: string;
  partId: string;
}

export function PracticeScreen({ songId, partId }: Props) {
  const [song, setSong] = useState<LoadedSong | null>(null);
  const [progress, setProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSong(null);
    setError(null);
    loadSong(songId, partId, (loaded, total) => !cancelled && setProgress({ loaded, total }))
      .then((s) => {
        if (cancelled) return;
        setSong(s);
        updateSettings({
          lastSongId: songId,
          lastPartBySong: { ...getSettings().lastPartBySong, [songId]: partId },
        });
      })
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [songId, partId]);

  if (error) {
    return (
      <div className="screen">
        <div className="card error" role="alert">
          <h2>{t("practice.loadError")}</h2>
          <p className="small">{error}</p>
          <a className="btn" href={href({ name: "songs" })}>
            {t("common.back")}
          </a>
        </div>
      </div>
    );
  }
  if (!song) {
    const pct =
      progress && progress.total ? Math.round((progress.loaded / progress.total) * 100) : 0;
    return (
      <div className="screen center">
        <p>{t("practice.loading")}</p>
        <progress max={100} value={pct} aria-label={t("practice.loading")} />
        <p className="muted small">
          {progress
            ? t("practice.loadingBytes", {
                a: num(progress.loaded / 1e6, 1),
                b: num(progress.total / 1e6, 1),
              })
            : ""}
        </p>
      </div>
    );
  }
  return <Practice song={song} />;
}

function Practice({ song }: { song: LoadedSong }) {
  const [ctrl, setCtrl] = useState<PracticeController | null>(null);
  useEffect(() => {
    const c = new PracticeController(song);
    setCtrl(c);
    return () => c.dispose();
  }, [song]);
  if (!ctrl) return null;
  return <PracticeView song={song} ctrl={ctrl} />;
}

function PracticeView({ song, ctrl }: { song: LoadedSong; ctrl: PracticeController }) {
  const settings = useSettings();
  const snap: Snapshot = useSyncExternalStore(
    (cb) => ctrl.subscribe(cb),
    () => ctrl.snapshot,
  );
  const m = song.manifest;
  const part = m.parts.find((p) => p.id === song.partId)!;
  const measures = m.measures;
  const [fromOcc, setFromOcc] = useState(0);
  const [toOcc, setToOcc] = useState(measures.length - 1);
  const [loop, setLoop] = useState(false);
  const [view, setView] = useState<"live" | "report">("live");
  const [segIdx, setSegIdx] = useState(0);
  const [selectedNote, setSelectedNote] = useState<string | null>(null);
  const [scrubNow, setScrubNow] = useState<number | null>(null);
  const [hud, setHud] = useState({ measure: measures[0]!.number, lyric: "", now: 0 });
  const [showMix, setShowMix] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  /**
   * The last take as saved, plus its recording (kept in memory only, for replay). Lets the
   * singer send it with the audio even when "keep audio" is off: the click is the consent.
   */
  const lastSent = useRef<{ record: TakeRecord; withAudio: () => TakeRecord } | null>(null);
  const range = useMemo(
    () => ({
      from: measures[fromOcc]!.startSeconds,
      to: measures[Math.max(fromOcc, toOcc)]!.endSeconds,
    }),
    [measures, fromOcc, toOcc],
  );
  const reducedMotion = useMemo(
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    [],
  );
  const thresholds = thresholdsFor(settings.strictness, settings.pitchToleranceCents);

  useEffect(() => {
    ctrl.applyVolumes();
  }, [
    ctrl,
    settings.partVolume,
    settings.othersVolume,
    settings.metronomeVolume,
    settings.metronome,
  ]);

  // Switch to the report when results arrive, and save the take (I08).
  const results = snap.results;
  useEffect(() => {
    if (!results) return;
    setView("report");
    setSegIdx(results.length - 1);
    setSelectedNote(null);
    setScrubNow(results[results.length - 1]!.from);
    const take = ctrl.lastTake;
    const id = newTakeId();
    const label = `${measures[fromOcc]!.number}–${measures[toOcc]!.number}`;
    const record: TakeRecord = {
      schema: 1,
      id,
      createdAt: Date.now(),
      songId: m.id,
      songTitle: m.title,
      contentHash: m.contentHash,
      partId: part.id,
      partLabel: part.label,
      range: { from: range.from, to: range.to, label },
      strictness: getSettings().strictness,
      pitchToleranceCents: getSettings().pitchToleranceCents,
      calibrated: snap.calibrated,
      latencyMs: snap.latencyMs,
      profileId: null,
      segments: results,
      audio:
        getSettings().keepTakeAudio && take
          ? {
              ...compactAudio(take.pcm, take.sampleRate),
              firstFrame: take.firstFrame,
              contextRate: take.sampleRate,
              segments: take.segments,
            }
          : null,
    };
    lastSent.current = {
      record,
      withAudio: () =>
        take && !record.audio
          ? {
              ...record,
              audio: {
                ...compactAudio(take.pcm, take.sampleRate),
                firstFrame: take.firstFrame,
                contextRate: take.sampleRate,
                segments: take.segments,
              },
            }
          : record,
    };
    void saveTake(record)
      .then(() => setSaved(id))
      .catch(() => setSaved(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results]);

  // HUD at ~8 Hz: measure number and current lyric line.
  useEffect(() => {
    const id = window.setInterval(() => {
      const now = scrubNow ?? ctrl.displayNow();
      let occ = measures[0]!;
      for (const x of measures) if (x.startSeconds <= now + 1e-6) occ = x;
      const phrase = song.timeline.phrases.find(
        (p) => p.endSeconds + 0.3 >= now && p.startSeconds - 1.5 <= now,
      );
      let lyric = "";
      if (phrase && settings.showLyrics) {
        const byId = new Map(song.timeline.notes.map((n) => [n.id, n]));
        lyric = phrase.noteIds
          .map((id) => byId.get(id)?.lyric)
          .filter((l) => !!l)
          .map((l) => l!.text + (l!.syllabic === "begin" || l!.syllabic === "middle" ? "" : " "))
          .join("")
          .trim();
      }
      setHud((h) =>
        h.measure === occ.number && h.lyric === lyric ? h : { measure: occ.number, lyric, now },
      );
    }, 125);
    return () => window.clearInterval(id);
  }, [ctrl, measures, song, settings.showLyrics, scrubNow]);

  const seg = view === "report" && results ? results[Math.min(segIdx, results.length - 1)] : null;
  const markers = useMemo(() => {
    if (!seg) return undefined;
    const mk = new Map<string, NoteMarker>();
    for (const r of seg.report.notes) {
      mk.set(r.noteId, {
        noteId: r.noteId,
        status: r.status,
        attack: r.attackDirection,
        convergedAt:
          r.converged && r.onsetSeconds !== null && r.convergenceMs !== null
            ? r.onsetSeconds + (r.convergenceMs / 1000) * (seg.rate ?? 1)
            : null,
      });
    }
    return mk;
  }, [seg]);
  const reviewTrace = useMemo(() => {
    if (!seg) return null;
    const out = [];
    for (let i = 0; i < seg.trace.t.length; i++) {
      out.push({
        t: seg.trace.t[i]!,
        midi: seg.trace.midi[i]!,
        conf: seg.trace.conf[i]!,
        db: seg.trace.db[i]!,
      });
    }
    return out;
  }, [seg]);

  const getState = useCallback((): HighwayState => {
    const s = getSettings();
    const reviewing = view === "report" && reviewTrace && !ctrl.player.playing;
    const now = reviewing ? (scrubNow ?? range.from) : ctrl.displayNow();
    return {
      now,
      notes: song.timeline.notes,
      measures,
      marks: song.timeline.marks,
      tempoMap: song.manifest.tempoMap,
      trace: reviewing ? reviewTrace : ctrl.live,
      toleranceCents: thresholds.sustainAcceptableCents,
      timeScale: reviewing ? (seg?.rate ?? 1) : ctrl.player.rate,
      loop:
        loop || fromOcc > 0 || toOcc < measures.length - 1 ? { a: range.from, b: range.to } : null,
      lit: reviewing ? new Map() : ctrl.lit,
      markers: reviewing ? markers : undefined,
      selectedNoteId: selectedNote,
      showTargets: s.showTargets,
      showLyrics: s.showLyrics,
      showCents: s.showCents,
      reducedMotion,
      pxPerSecond: 110 * s.timeZoom,
      playheadX: 0.3,
      tonic: null,
      countIn: null,
    };
  }, [
    ctrl,
    song,
    measures,
    thresholds.sustainAcceptableCents,
    loop,
    fromOcc,
    toOcc,
    range,
    view,
    reviewTrace,
    markers,
    selectedNote,
    scrubNow,
    reducedMotion,
    seg?.rate,
  ]);

  const onTapNote = (id: string | null) => {
    if (view === "report") setSelectedNote(id);
  };
  const onScrub = (d: number) => {
    if (view === "report" && !ctrl.player.playing)
      setScrubNow((x) => Math.max(0, (x ?? range.from) + d));
    else if (!ctrl.player.playing) ctrl.seek(Math.max(0, ctrl.player.position + d));
  };

  const occLabel = (i: number) => {
    const x = measures[i]!;
    return x.pass > 1 ? t("practice.measurePass", { n: x.number, pass: x.pass }) : x.number;
  };
  const sections = measures.map((x, i) => ({ i, mark: x.rehearsalMark })).filter((x) => x.mark);
  const rates = ctrl.rates;
  const pct = (r: number) => t("practice.speedPct", { pct: num(r * 100) });
  /** Select the measures covering [a, b] as the practice range, looped. */
  const loopRange = (a: number, b: number) => {
    const fi = Math.max(
      0,
      measures.findIndex((x) => x.endSeconds > a + 0.01),
    );
    let ti = fi;
    while (ti + 1 < measures.length && measures[ti + 1]!.startSeconds < b - 0.01) ti++;
    setFromOcc(fi);
    setToOcc(ti);
    setLoop(true);
    setView("live");
    ctrl.seek(measures[fi]!.startSeconds);
  };
  const tempo =
    m.tempoMap.length === 1 ? `♩=${num(m.tempoMap[0]!.bpm)}` : t("practice.tempoChanges");

  return (
    <div className="practice">
      <header className="practice-head">
        <div className="title-block">
          <a className="back" href={href({ name: "songs" })} aria-label={t("common.back")}>
            ◀
          </a>
          <div>
            <h1 className="song-title">{m.title}</h1>
            <p className="meta">
              {part.label} · {t("practice.measure", { n: hud.measure })} · {tempo}
              {part.range
                ? ` · ${midiName(part.range.minMidi)}–${midiName(part.range.maxMidi)}`
                : ""}
            </p>
          </div>
        </div>
        <div className="mic-status">
          {snap.micOn ? (
            <button className="mic-on" onClick={() => ctrl.closeMic()} aria-label={t("mic.stop")}>
              <span className="dot" aria-hidden="true">
                ●
              </span>
              <span
                className="level"
                style={{ width: `${Math.round(Math.min(1, snap.level * 1.5) * 100)}%` }}
              />
              {t("mic.on")}
            </button>
          ) : (
            <button className="btn small ghost" onClick={() => void ctrl.openMic()}>
              {t("mic.showVoice")}
            </button>
          )}
        </div>
      </header>

      {snap.micError && <MicErrorBanner kind={snap.micError} />}
      {snap.micOn && snap.micBluetooth && <p className="banner warn">{t("mic.bluetooth")}</p>}
      {snap.micOn && snap.micForcedOn.length > 0 && (
        <p className="banner">
          {t("mic.forcedOn", { list: snap.micForcedOn.map((x) => t(`mic.flag.${x}`)).join(", ") })}
        </p>
      )}
      {snap.micOn && !snap.calibrated && (
        <p className="banner">
          {t("practice.notCalibrated")}{" "}
          <a href={href({ name: "calibration" })}>{t("practice.calibrateNow")}</a>
        </p>
      )}
      {snap.ownGuideWarning && <p className="banner warn">{t("practice.ownGuideWarning")}</p>}

      <div className="highway-wrap">
        <HighwayCanvas
          className="highway"
          getState={getState}
          onTapNote={onTapNote}
          onScrub={onScrub}
          ariaLabel={t("practice.highwayLabel")}
        />
        {snap.analyzing !== null && (
          <div className="overlay" role="status">
            <p>{t("practice.analyzing")}</p>
            <progress max={1} value={snap.analyzing} />
          </div>
        )}
      </div>
      {settings.showLyrics && (
        <p className="lyric-line" aria-live="off">
          {hud.lyric || " "}
        </p>
      )}

      <section className="transport" aria-label={t("practice.transport")}>
        <div className="row wrap">
          {snap.playing ? (
            <button className="btn big" onClick={() => ctrl.stop()}>
              ■ {t("practice.stop")}
            </button>
          ) : (
            <>
              <button
                className="btn big"
                disabled={snap.loadingRates !== null}
                onClick={() => {
                  setView("live");
                  void ctrl.play("listen", range, loop);
                }}
              >
                ▶ {t("practice.listen")}
              </button>
              <button
                className="btn big accent"
                disabled={snap.loadingRates !== null}
                onClick={() => {
                  setView("live");
                  void ctrl.play("check", range, loop);
                }}
              >
                ● {t("practice.check")}
              </button>
            </>
          )}
          {snap.playing && snap.rate < 1 && (
            <span className="chip selected" role="status">
              {t("practice.passSpeed", { pct: num(snap.rate * 100) })}
            </span>
          )}
          {snap.mode === "check" && snap.playing && (
            <>
              <span className="rec" role="status">
                ● {t("practice.recording", { s: num(snap.recordingSeconds) })}
              </span>
              <label className="toggle small">
                <input
                  type="checkbox"
                  checked={snap.ownGuideWarning}
                  onChange={(e) => ctrl.setOwnGuideDuringCheck(e.target.checked)}
                />
                {t("practice.hearMyPart")}
              </label>
            </>
          )}
          {results && view === "live" && !snap.playing && (
            <button className="btn ghost" onClick={() => setView("report")}>
              {t("practice.showReport")}
            </button>
          )}
          {view === "report" && (
            <button className="btn ghost" onClick={() => setView("live")}>
              {t("practice.backToLive")}
            </button>
          )}
        </div>
        <div className="row wrap">
          <label>
            {t("practice.from")}{" "}
            <select
              value={fromOcc}
              disabled={snap.playing}
              onChange={(e) => {
                const v = Number(e.target.value);
                setFromOcc(v);
                if (v > toOcc) setToOcc(v);
                ctrl.seek(measures[v]!.startSeconds);
              }}
            >
              {measures.map((_, i) => (
                <option key={i} value={i}>
                  {occLabel(i)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("practice.to")}{" "}
            <select
              value={toOcc}
              disabled={snap.playing}
              onChange={(e) => setToOcc(Math.max(fromOcc, Number(e.target.value)))}
            >
              {measures.map((_, i) => (
                <option key={i} value={i} disabled={i < fromOcc}>
                  {occLabel(i)}
                </option>
              ))}
            </select>
          </label>
          <label className="toggle">
            <input
              type="checkbox"
              checked={loop}
              disabled={snap.playing}
              onChange={(e) => setLoop(e.target.checked)}
            />
            {t("practice.loop")}
          </label>
          <button
            className="btn small ghost"
            disabled={snap.playing}
            onClick={() => {
              setFromOcc(0);
              setToOcc(measures.length - 1);
              setLoop(false);
              ctrl.seek(0);
            }}
          >
            {t("practice.wholeSong")}
          </button>
          <button
            className="btn small ghost"
            onClick={() => setShowMix((x) => !x)}
            aria-expanded={showMix}
          >
            {t("practice.mix")}
          </button>
        </div>
        {sections.length > 0 && (
          <div className="row wrap">
            {sections.map((s) => (
              <button
                key={s.i}
                className="chip"
                disabled={snap.playing}
                onClick={() => {
                  setFromOcc(s.i);
                  const next = sections.find((x) => x.i > s.i);
                  setToOcc(next ? next.i - 1 : measures.length - 1);
                  ctrl.seek(measures[s.i]!.startSeconds);
                }}
              >
                {s.mark}
              </button>
            ))}
          </div>
        )}
        {rates.length > 1 && (
          <div className="row wrap speed-row">
            <span>{t("practice.speed")}</span>
            <div className="segmented" role="radiogroup" aria-label={t("practice.speed")}>
              {rates.map((r) => (
                <button
                  key={r}
                  role="radio"
                  aria-checked={settings.playbackRate === r}
                  className={`chip${settings.playbackRate === r ? " selected" : ""}`}
                  disabled={snap.playing}
                  onClick={() => updateSettings({ playbackRate: r })}
                >
                  {pct(r)}
                </button>
              ))}
            </div>
            <label className="toggle">
              <input
                type="checkbox"
                checked={settings.progressiveLoop}
                disabled={snap.playing}
                onChange={(e) => updateSettings({ progressiveLoop: e.target.checked })}
              />
              {t("practice.progressive")}
            </label>
            {settings.progressiveLoop && (
              <span className="small muted">
                {loop
                  ? t("practice.progressiveHelp", {
                      list: passRates(rates, settings.playbackRate, true).map(pct).join(" → "),
                    })
                  : t("practice.loop") + " ?"}
              </span>
            )}
          </div>
        )}
        {snap.loadingRates && (
          <p className="small" role="status">
            {t("practice.loadingSlow", {
              a: num(snap.loadingRates.loaded / 1e6, 1),
              b: num(snap.loadingRates.total / 1e6, 1),
            })}
          </p>
        )}
        {showMix && <MixPanel />}
      </section>

      {view === "report" && results && seg && (
        <>
          {results.length > 1 && (
            <div className="row wrap" role="tablist">
              {results.map((r, i) => (
                <button
                  key={r.segmentId}
                  role="tab"
                  aria-selected={i === segIdx}
                  className={`chip${i === segIdx ? " selected" : ""}`}
                  onClick={() => {
                    setSegIdx(i);
                    setScrubNow(r.from);
                  }}
                >
                  {t("practice.pass", { n: i + 1 })}
                </button>
              ))}
            </div>
          )}
          {saved && <p className="muted small">{t("practice.saved")}</p>}
          <ReportView
            report={seg.report}
            notes={song.timeline.notes}
            selectedNoteId={selectedNote}
            onSelectNote={(id) => {
              setSelectedNote(id);
              const n = song.timeline.notes.find((x) => x.id === id);
              if (n) setScrubNow(Math.max(0, n.startSeconds - 1));
            }}
            onReplay={(a, b) => void ctrl.replay(a, b, seg.segmentId)}
            onReplayAll={() => void ctrl.replay(seg.from, seg.to, seg.segmentId)}
            rate={seg.rate ?? 1}
            onLoop={loopRange}
            onWork={(a, b, okShare) => {
              // Start slow when most of it is off, a bit slow otherwise; speed up each pass.
              const slowest = rates[rates.length - 1]!;
              const start = okShare < 0.5 ? slowest : (rates.find((r) => r < 1) ?? 1);
              updateSettings({ playbackRate: start, progressiveLoop: rates.length > 1 });
              loopRange(a, b);
            }}
          />
          {lastSent.current && <SendTake take={lastSent.current} />}
          {seg.report.summary.calibrated ? null : (
            <p className="muted small">
              {t("practice.latencyUsed", { ms: approx(snap.latencyMs, 5) })}
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** "Send this take to the organiser (with the audio)" under the report. */
function SendTake({ take }: { take: { record: TakeRecord; withAudio: () => TakeRecord } }) {
  const [state, setState] = useState<"idle" | "form" | "busy" | "sent">("idle");
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const id = take.record.id;
  useEffect(() => {
    setState("idle");
    setError(null);
  }, [id]);
  if (state === "sent") return <p role="status">{t("takes.sent", { n: 1 })}</p>;
  if (state === "idle")
    return (
      <button className="btn ghost" onClick={() => setState("form")}>
        {t("report.sendTake")}
      </button>
    );
  return (
    <div className="card send-card">
      <p>{t("report.sendTakeExplain")}</p>
      <label className="stack">
        {t("takes.sendComment")}
        <textarea
          rows={3}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder={t("takes.sendCommentPlaceholder")}
        />
      </label>
      {error && <p role="alert">{t("takes.sendFailed", { error })}</p>}
      <div className="row wrap">
        <button
          className="btn accent"
          disabled={state === "busy"}
          onClick={() => {
            setState("busy");
            sendTakes([take.withAudio()], comment.trim())
              .then(() => setState("sent"))
              .catch((e: unknown) => {
                setError(e instanceof Error ? e.message : String(e));
                setState("form");
              });
          }}
        >
          {state === "busy" ? t("takes.sending") : t("takes.send")}
        </button>
        <button className="btn ghost" disabled={state === "busy"} onClick={() => setState("idle")}>
          {t("common.cancel")}
        </button>
      </div>
    </div>
  );
}

function MixPanel() {
  const s = useSettings();
  const slider = (
    key: "partVolume" | "othersVolume" | "metronomeVolume" | "replayVoiceVolume",
    label: string,
  ) => (
    <label className="slider">
      {label}
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={s[key]}
        onChange={(e) => updateSettings({ [key]: Number(e.target.value) })}
      />
    </label>
  );
  return (
    <div className="mix card">
      {slider("partVolume", t("mix.myPart"))}
      {slider("othersVolume", t("mix.others"))}
      {slider("replayVoiceVolume", t("mix.replayVoice"))}
      <label className="toggle">
        <input
          type="checkbox"
          checked={s.metronome}
          onChange={(e) => updateSettings({ metronome: e.target.checked })}
        />
        {t("mix.metronome")}
      </label>
      {slider("metronomeVolume", t("mix.metronomeVolume"))}
      <label>
        {t("mix.countIn")}{" "}
        <select
          value={s.countInBars}
          onChange={(e) => updateSettings({ countInBars: Number(e.target.value) })}
        >
          <option value={0}>{t("mix.countIn0")}</option>
          <option value={1}>{t("mix.countIn1")}</option>
          <option value={2}>{t("mix.countIn2")}</option>
        </select>
      </label>
      <label className="slider">
        {t("mix.zoom")}
        <input
          type="range"
          min={0.4}
          max={2.5}
          step={0.1}
          value={s.timeZoom}
          onChange={(e) => updateSettings({ timeZoom: Number(e.target.value) })}
        />
      </label>
      <label className="toggle">
        <input
          type="checkbox"
          checked={s.showTargets}
          onChange={(e) => updateSettings({ showTargets: e.target.checked })}
        />
        {t("mix.showTargets")}
      </label>
      <label className="toggle">
        <input
          type="checkbox"
          checked={s.showLyrics}
          onChange={(e) => updateSettings({ showLyrics: e.target.checked })}
        />
        {t("mix.showLyrics")}
      </label>
      <label className="toggle">
        <input
          type="checkbox"
          checked={s.showCents}
          onChange={(e) => updateSettings({ showCents: e.target.checked })}
        />
        {t("mix.showCents")}
      </label>
    </div>
  );
}

export function MicErrorBanner({ kind }: { kind: string }) {
  return (
    <div className="banner error" role="alert">
      <strong>{t(`micError.${kind}.title`)}</strong> {t(`micError.${kind}.body`)}
    </div>
  );
}
