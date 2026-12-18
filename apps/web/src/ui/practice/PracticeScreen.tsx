import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { midiName, thresholdsFor } from "@poppitch/core";
import { loadSong, snapSpeed, type LoadedSong } from "../../audio/loader";
import { href } from "../../app/router";
import { getSettings, updateSettings, useSettings } from "../../app/settings";
import { approx, num, t } from "../../i18n/i18n";
import type { HighwayState, NoteMarker } from "../../render/highway";
import { compactAudio, newTakeId, saveTake, sendTakes, type TakeRecord } from "../../storage/takes";
import { HighwayCanvas } from "../HighwayCanvas";
import { Icon } from "../Icon";
import { ReportView } from "../ReportView";
import { Timeline } from "./Timeline";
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
    // What was actually sung (a check may start mid-song or be stopped early).
    const sungFrom = Math.min(...results.map((r) => r.from));
    const sungTo = Math.max(...results.map((r) => r.to));
    const occOf = (x: number) => {
      let i = 0;
      while (i + 1 < measures.length && measures[i + 1]!.startSeconds <= x) i++;
      return i;
    };
    const label = `${measures[occOf(sungFrom)]!.number}–${measures[occOf(Math.max(sungFrom, sungTo - 0.01))]!.number}`;
    const record: TakeRecord = {
      schema: 1,
      id,
      createdAt: Date.now(),
      songId: m.id,
      songTitle: m.title,
      contentHash: m.contentHash,
      partId: part.id,
      partLabel: part.label,
      range: { from: sungFrom, to: sungTo, label },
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
      // A rhythm part has no pitch to follow: its lanes instead of a voice trace.
      trace: part.rhythm ? [] : reviewing ? reviewTrace : ctrl.live,
      ...(part.rhythm ? { rhythmLanes: part.rhythm.lanes } : {}),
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
      keysOn: ctrl.player.cueKeys,
    };
  }, [
    ctrl,
    song,
    part.rhythm,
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
  const pct = (r: number) => t("practice.speedPct", { pct: num(r * 100) });
  // Speeds offered for this part, fastest first (every 5 % when it can be rendered here).
  const speeds = ctrl.speeds;
  // Replay speed of the report (null = the speed the take was sung at).
  const [replayRate, setReplayRate] = useState<number | null>(null);
  const nearest = (r: number) =>
    speeds.reduce((b, x) => (Math.abs(x - r) < Math.abs(b - r) ? x : b), 1);
  const speed = nearest(snapSpeed(settings.playbackRate));
  const speedIdx = speeds.indexOf(speed);
  const setSpeed = (r: number) => updateSettings({ playbackRate: nearest(r) });
  /** One step slower (+1) or faster (−1) among the offered speeds. */
  const stepSpeed = (dir: 1 | -1) => {
    const cur = speeds.indexOf(nearest(snapSpeed(getSettings().playbackRate)));
    const j = Math.max(0, Math.min(speeds.length - 1, cur + dir));
    updateSettings({ playbackRate: speeds[j]! });
  };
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

  // ---- Navigation in the song (transport buttons, timeline, keyboard, wheel) ----
  const nowSeconds = () =>
    view === "report" && !ctrl.player.playing ? (scrubNow ?? range.from) : ctrl.displayNow();
  const occIndexAt = (s: number) => {
    let i = 0;
    while (i + 1 < measures.length && measures[i + 1]!.startSeconds <= s + 0.01) i++;
    return i;
  };
  /** Moves to `p`. While listening, playback restarts there; during a check, moving is off. */
  const go = (p: number) => {
    const q = Math.max(0, Math.min(measures[measures.length - 1]!.endSeconds - 0.05, p));
    if (snap.playing) {
      if (snap.mode !== "listen") return;
      ctrl.stop();
      ctrl.seek(q);
      void ctrl.play("listen", q >= range.from && q < range.to ? range : wholeRange, loop, {
        quick: true,
      });
      return;
    }
    if (view === "report") setScrubNow(q);
    else ctrl.seek(q);
  };
  const wholeRange = { from: 0, to: measures[measures.length - 1]!.endSeconds };
  const goStart = () => {
    const n = nowSeconds();
    go(n > range.from + 0.3 || n < range.from - 0.01 ? range.from : 0);
  };
  const goPrev = () => {
    const n = nowSeconds();
    const i = occIndexAt(n);
    go(
      n - measures[i]!.startSeconds > 0.4
        ? measures[i]!.startSeconds
        : measures[Math.max(0, i - 1)]!.startSeconds,
    );
  };
  const goNext = () => {
    const i = occIndexAt(nowSeconds());
    if (i + 1 < measures.length) go(measures[i + 1]!.startSeconds);
  };
  /** Whole song and moved into it: a check starts at the current measure, not at the top. */
  const checkRange = () => {
    const whole = fromOcc === 0 && toOcc === measures.length - 1 && !loop;
    const p = ctrl.player.position;
    return whole && p > 0.5 ? { from: measures[occIndexAt(p)]!.startSeconds, to: range.to } : range;
  };
  const listen = () => {
    setView("live");
    void ctrl.play("listen", range, loop);
  };
  const check = () => {
    setView("live");
    void ctrl.play("check", checkRange(), loop);
  };
  const setRange = (a: number, b: number) => {
    setFromOcc(a);
    setToOcc(b);
    if (!snap.playing) ctrl.seek(measures[a]!.startSeconds);
  };
  const wholeSong = () => {
    setFromOcc(0);
    setToOcc(measures.length - 1);
    setLoop(false);
    if (!snap.playing) ctrl.seek(0);
  };

  // Keyboard shortcuts (ignored while typing in a field).
  const keys = useRef({
    listen,
    check,
    goStart,
    goPrev,
    goNext,
    stop: () => ctrl.stop(),
    toggleLoop: () => setLoop((x) => !x),
    stepSpeed,
    playing: snap.playing,
  });
  keys.current = {
    listen,
    check,
    goStart,
    goPrev,
    goNext,
    stop: () => ctrl.stop(),
    toggleLoop: () => setLoop((x) => !x),
    stepSpeed,
    playing: snap.playing,
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (
        el &&
        (el.closest("input, select, textarea, [role=slider]") || e.metaKey || e.ctrlKey || e.altKey)
      )
        return;
      const k = keys.current;
      if (e.key === " ") {
        if (k.playing) k.stop();
        else k.listen();
      } else if (e.key === "r" || e.key === "R") {
        if (!k.playing) k.check();
      } else if (e.key === "ArrowLeft") k.goPrev();
      else if (e.key === "ArrowRight") k.goNext();
      else if (e.key === "Home") k.goStart();
      else if (e.key === "l" || e.key === "L") {
        if (!k.playing) k.toggleLoop();
      } else if (e.key === "-" || e.key === "+" || e.key === "=") {
        if (!k.playing) k.stepSpeed(e.key === "-" ? 1 : -1);
      } else if (e.key === "Escape") {
        if (k.playing) k.stop();
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Side panel: always shown on wide screens; a bottom sheet on narrow ones.
  const [sheet, setSheet] = useState(false);
  useEffect(() => {
    if (results) setSheet(true);
  }, [results]);
  const showReport = view === "report" && results && seg;
  const rangeLabel =
    fromOcc === 0 && toOcc === measures.length - 1
      ? t("practice.wholeSong")
      : t("practice.rangeLabel", { a: occLabel(fromOcc), b: occLabel(toOcc) });

  return (
    <div className={`practice${sheet ? " sheet-open" : ""}`}>
      <header className="p-top">
        <a className="icon-btn" href={href({ name: "songs" })} aria-label={t("common.back")}>
          <Icon name="back" />
        </a>
        <div className="p-title">
          <h1 className="song-title">{m.title}</h1>
          <p className="meta">
            <span className="pill">{part.label}</span>
            <span>{t("practice.measure", { n: hud.measure })}</span>
            <span>{tempo}</span>
            {part.range && !part.rhythm && (
              <span className="hide-narrow">
                {midiName(part.range.minMidi)}–{midiName(part.range.maxMidi)}
              </span>
            )}
          </p>
        </div>
        <div className="mic-status">
          {snap.micOn ? (
            <button className="mic-on" onClick={() => ctrl.closeMic()} aria-label={t("mic.stop")}>
              <span className="dot" aria-hidden="true" />
              <span
                className="level"
                style={{ width: `${Math.round(Math.min(1, snap.level * 1.5) * 100)}%` }}
              />
              {t("mic.on")}
            </button>
          ) : (
            <button className="btn small ghost on-dark" onClick={() => void ctrl.openMic()}>
              <Icon name="mic" size={18} />
              {t("mic.showVoice")}
            </button>
          )}
          {snap.micOn && snap.clipping && (
            <span className="mic-clip" role="status">
              {t("mic.clipping")}
            </span>
          )}
        </div>
      </header>

      <div className="p-banners">
        {snap.rendering !== null && (
          <p className="banner" role="status">
            {t("practice.rendering", {
              pct: num(speed * 100),
              done: num(Math.round(snap.rendering * 100)),
            })}
          </p>
        )}
        {snap.micError && <MicErrorBanner kind={snap.micError} />}
        {snap.micMissing && <MissingMicBanner />}
        {snap.micOn && snap.micBluetooth && <p className="banner warn">{t("mic.bluetooth")}</p>}
        {snap.micOn && snap.micForcedOn.length > 0 && (
          <p className="banner">
            {t("mic.forcedOn", {
              list: snap.micForcedOn.map((x) => t(`mic.flag.${x}`)).join(", "),
            })}
          </p>
        )}
        {snap.micOn && !snap.calibrated && (
          <p className="banner">
            {t(part.rhythm ? "practice.notCalibratedRhythm" : "practice.notCalibrated")}{" "}
            <a href={href({ name: "calibration" })}>{t("practice.calibrateNow")}</a>
          </p>
        )}
        {snap.ownGuideWarning && <p className="banner warn">{t("practice.ownGuideWarning")}</p>}
      </div>

      <div className="p-stage">
        <HighwayCanvas
          className="highway"
          getState={getState}
          onTapNote={onTapNote}
          onKey={(m) => void ctrl.playKey(m)}
          onScrub={onScrub}
          ariaLabel={t("practice.highwayLabel")}
        />
        {settings.showLyrics && hud.lyric && (
          <p className="lyric-line" aria-live="off">
            {hud.lyric}
          </p>
        )}
        {snap.analyzing !== null && (
          <div className="overlay" role="status">
            <p>{t("practice.analyzing")}</p>
            <progress max={1} value={snap.analyzing} />
          </div>
        )}
      </div>

      <Timeline
        measures={measures}
        fromOcc={fromOcc}
        toOcc={toOcc}
        loop={loop}
        disabled={snap.playing && snap.mode === "check"}
        getNow={nowSeconds}
        onSeek={go}
        onRange={(a, b) => !snap.playing && setRange(a, b)}
      />

      <footer className="p-transport" aria-label={t("practice.transport")}>
        <div className="t-group">
          <button
            className="icon-btn"
            onClick={goStart}
            aria-label={t("practice.toStart")}
            title={`${t("practice.toStart")} (${t("practice.toStartKey")})`}
          >
            <Icon name="toStart" />
          </button>
          <button
            className="icon-btn"
            onClick={goPrev}
            aria-label={t("practice.prevMeasure")}
            title={t("practice.prevMeasure") + " (←)"}
          >
            <Icon name="prev" />
          </button>
          {snap.playing ? (
            <button className="btn big t-main" onClick={() => ctrl.stop()} title="Espace">
              <Icon name="stop" />
              {t("practice.stop")}
            </button>
          ) : (
            <>
              <button
                className="btn big t-main"
                disabled={snap.loadingRates !== null}
                onClick={listen}
                title="Espace"
              >
                <Icon name="play" />
                {t("practice.listen")}
              </button>
              <button
                className="btn big accent t-main"
                disabled={snap.loadingRates !== null}
                onClick={check}
                title="R"
              >
                <Icon name="record" />
                {t("practice.check")}
              </button>
            </>
          )}
          <button
            className="icon-btn"
            onClick={goNext}
            aria-label={t("practice.nextMeasure")}
            title={t("practice.nextMeasure") + " (→)"}
          >
            <Icon name="next" />
          </button>
        </div>
        <div className="t-group t-status">
          {snap.mode === "check" && snap.playing ? (
            <span className="rec" role="status">
              <span className="rec-dot" aria-hidden="true" />
              {t("practice.recording", { s: num(snap.recordingSeconds) })}
            </span>
          ) : (
            <button
              className={`chip${loop ? " selected" : ""}`}
              aria-pressed={loop}
              disabled={snap.playing}
              onClick={() => setLoop((x) => !x)}
              title="L"
            >
              <Icon name="loop" size={16} /> {t("practice.loop")}
            </button>
          )}
          <span className="range-label">{rangeLabel}</span>
          {snap.playing && snap.rate < 1 && (
            <span className="chip selected" role="status">
              {t("practice.passSpeed", { pct: num(snap.rate * 100) })}
            </span>
          )}
          {snap.mode === "check" && snap.playing && (
            <label className="toggle small">
              <input
                type="checkbox"
                checked={snap.ownGuideWarning}
                onChange={(e) => ctrl.setOwnGuideDuringCheck(e.target.checked)}
              />
              {t("practice.hearMyPart")}
            </label>
          )}
        </div>
        <div className="t-group t-right">
          <div className="speed-stepper" role="group" aria-label={t("practice.speed")}>
            <button
              type="button"
              className="icon-btn"
              aria-label={t("practice.slower")}
              disabled={snap.playing || speedIdx >= speeds.length - 1}
              onClick={() => stepSpeed(1)}
            >
              −
            </button>
            <button
              type="button"
              className={`stepper-value${speed < 1 ? " slowed" : ""}`}
              title={t("practice.speedReset")}
              aria-label={t("practice.speedValue", { pct: num(speed * 100) })}
              disabled={snap.playing || speed === 1}
              onClick={() => setSpeed(1)}
            >
              {pct(speed)}
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label={t("practice.faster")}
              disabled={snap.playing || speedIdx <= 0}
              onClick={() => stepSpeed(-1)}
            >
              +
            </button>
          </div>
          {results && !snap.playing && (
            <button
              className={`btn small${view === "report" ? " accent" : ""}`}
              onClick={() => {
                setView(view === "report" ? "live" : "report");
                setSheet(true);
              }}
            >
              <Icon name="chart" size={18} />
              {view === "report" ? t("practice.backToLive") : t("practice.showReport")}
            </button>
          )}
          <button
            className="icon-btn panel-toggle"
            aria-expanded={sheet}
            aria-label={t("practice.options")}
            onClick={() => setSheet((x) => !x)}
          >
            <Icon name="sliders" />
          </button>
        </div>
      </footer>

      <aside
        className="p-panel"
        aria-label={showReport ? t("report.summary") : t("practice.options")}
      >
        <div className="panel-head">
          <h2>{showReport ? t("practice.reportTitle") : t("practice.options")}</h2>
          <button
            className="icon-btn panel-close"
            aria-label={t("common.close")}
            onClick={() => setSheet(false)}
          >
            <Icon name="close" />
          </button>
        </div>
        {snap.loadingRates && (
          <p className="small" role="status">
            {t("practice.loadingSlow", {
              a: num(snap.loadingRates.loaded / 1e6, 1),
              b: num(snap.loadingRates.total / 1e6, 1),
            })}
          </p>
        )}
        {showReport && seg && results ? (
          <div className="panel-body">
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
              onReplay={(a, b) =>
                void ctrl.replay(a, b, seg.segmentId, true, replayRate ?? undefined)
              }
              onReplayAll={() =>
                void ctrl.replay(seg.from, seg.to, seg.segmentId, true, replayRate ?? undefined)
              }
              replaySpeeds={speeds}
              replayRate={replayRate}
              onReplayRate={setReplayRate}
              rate={seg.rate ?? 1}
              onLoop={loopRange}
              onWork={(a, b, okShare) => {
                // Start slow when most of it is off, a bit slow otherwise; speed up each pass.
                updateSettings({ playbackRate: okShare < 0.5 ? 0.6 : 0.8, progressiveLoop: true });
                loopRange(a, b);
              }}
            />
            {lastSent.current && <SendTake take={lastSent.current} />}
            {seg.report.summary.calibrated ? null : (
              <p className="muted small">
                {t("practice.latencyUsed", { ms: approx(snap.latencyMs, 5) })}
              </p>
            )}
          </div>
        ) : (
          <div className="panel-body">
            <section className="panel-section">
              <h3>{t("practice.passage")}</h3>
              <div className="range-selects">
                <label>
                  {t("practice.from")}
                  <select
                    value={fromOcc}
                    disabled={snap.playing}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setRange(v, Math.max(v, toOcc));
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
                  {t("practice.to")}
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
              </div>
              <div className="row wrap">
                <label className="toggle">
                  <input
                    type="checkbox"
                    checked={loop}
                    disabled={snap.playing}
                    onChange={(e) => setLoop(e.target.checked)}
                  />
                  {t("practice.loop")}
                </label>
                <button className="chip" disabled={snap.playing} onClick={wholeSong}>
                  {t("practice.wholeSong")}
                </button>
              </div>
              {sections.length > 0 && (
                <div className="row wrap">
                  {sections.map((s) => (
                    <button
                      key={s.i}
                      className={`chip${fromOcc === s.i ? " selected" : ""}`}
                      disabled={snap.playing}
                      onClick={() => {
                        const next = sections.find((x) => x.i > s.i);
                        setRange(s.i, next ? next.i - 1 : measures.length - 1);
                      }}
                    >
                      {s.mark}
                    </button>
                  ))}
                </div>
              )}
              <p className="small muted">{t("practice.passageHelp")}</p>
            </section>
            <section className="panel-section">
              <h3>{t("practice.speed")}</h3>
              <label className="speed-slider">
                <input
                  type="range"
                  min={0}
                  max={speeds.length - 1}
                  step={1}
                  value={speeds.length - 1 - speedIdx}
                  disabled={snap.playing || speeds.length < 2}
                  aria-valuetext={pct(speed)}
                  onChange={(e) =>
                    updateSettings({
                      playbackRate: speeds[speeds.length - 1 - Number(e.target.value)]!,
                    })
                  }
                />
                <output>{pct(speed)}</output>
              </label>
              <div className="row wrap">
                {[0.5, 0.6, 0.75, 0.9, 1]
                  .filter((r) => speeds.includes(r))
                  .map((r) => (
                    <button
                      key={r}
                      type="button"
                      className={`btn small${speed === r ? " accent" : ""}`}
                      disabled={snap.playing}
                      onClick={() => setSpeed(r)}
                    >
                      {pct(r)}
                    </button>
                  ))}
              </div>
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={settings.progressiveLoop}
                  disabled={snap.playing || speed >= 1}
                  onChange={(e) => updateSettings({ progressiveLoop: e.target.checked })}
                />
                {t("practice.progressive")}
              </label>
              {settings.progressiveLoop && speed < 1 && (
                <p className="small muted">
                  {loop
                    ? t("practice.progressiveHelp", {
                        list: passRates(speeds, speed, true).map(pct).join(" → "),
                      })
                    : t("practice.progressiveNeedsLoop")}
                </p>
              )}
              <p className="small muted">{t("practice.speedHelp")}</p>
            </section>
            <section className="panel-section">
              <h3>{t("practice.mix")}</h3>
              <MixPanel />
            </section>
            <section className="panel-section shortcuts">
              <h3>{t("practice.shortcuts")}</h3>
              <p className="small muted">{t("practice.shortcutsHelp")}</p>
            </section>
          </div>
        )}
      </aside>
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
    <div className="mix">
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
      <label className="toggle" title={t("mix.firstNoteHelp")}>
        <input
          type="checkbox"
          checked={s.firstNoteCue}
          onChange={(e) => updateSettings({ firstNoteCue: e.target.checked })}
        />
        {t("mix.firstNote")}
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

/** The remembered mic is not detected (unplugged, or its id renewed by the browser): the default mic
 * is in use; "Oublier ce micro" drops the remembered choice. */
export function MissingMicBanner() {
  const [gone, setGone] = useState(false);
  const { inputDeviceId, inputDeviceLabel } = getSettings();
  if (gone || !inputDeviceId) return null;
  return (
    <div className="banner warn" role="status">
      {inputDeviceLabel ? t("mic.missing", { label: inputDeviceLabel }) : t("mic.missingUnnamed")}{" "}
      <button
        className="btn small"
        onClick={() => {
          updateSettings({ inputDeviceId: null, inputDeviceLabel: null });
          setGone(true);
        }}
      >
        {t("mic.forget")}
      </button>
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
