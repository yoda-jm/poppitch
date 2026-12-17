import { useEffect, useRef, useState } from "react";
import {
  HarmonicDetector,
  analyzeClickSync,
  detectAll,
  makeChirp,
  measureRoundTrip,
  median,
  midiName,
  noiseFloorDb,
  hzToMidi,
  type RoundTripResult,
} from "@poppitch/core";
import {
  getAudioContext,
  heardContextTime,
  outputLatencyEstimate,
  resumeAudio,
} from "../../audio/context";
import { MicCapture, MicError, Recorder, listInputs } from "../../audio/mic";
import {
  emptyProfile,
  latencyMs,
  loadProfile,
  saveProfile,
  type CalibrationProfile,
} from "../../calibration/profile";
import { href } from "../../app/router";
import { getSettings, updateSettings } from "../../app/settings";
import { approx, num, t } from "../../i18n/i18n";
import { MicErrorBanner, MissingMicBanner } from "../practice/PracticeScreen";
import { toast } from "../toast";

type Step = "setup" | "input" | "roundtrip" | "clicks" | "ear" | "av" | "summary";
const STEPS: Step[] = ["setup", "input", "roundtrip", "clicks", "ear", "av", "summary"];

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Records the mic for `seconds` while `schedule` plays sounds; returns the recording and its time base. */
async function recordWhile(
  mic: MicCapture,
  seconds: number,
  schedule?: (ctx: AudioContext) => void,
) {
  const rec = new Recorder();
  const off = mic.onChunk((ff, s) => rec.push(ff, s));
  await sleep(150);
  schedule?.(mic.ctx);
  await sleep(seconds * 1000);
  off();
  return { x: rec.toBuffer(), t0: rec.firstFrame / mic.ctx.sampleRate, sr: mic.ctx.sampleRate };
}

function playBuffer(
  ctx: AudioContext,
  buf: AudioBuffer,
  at: number,
  gain = 1,
): AudioBufferSourceNode {
  const s = ctx.createBufferSource();
  s.buffer = buf;
  const g = ctx.createGain();
  g.gain.value = gain;
  s.connect(g);
  g.connect(ctx.destination);
  s.start(at);
  return s;
}

function clickBuffer(ctx: AudioContext): AudioBuffer {
  const sr = ctx.sampleRate;
  const b = ctx.createBuffer(1, Math.round(0.03 * sr), sr);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++)
    d[i] = 0.6 * Math.sin((2 * Math.PI * 1500 * i) / sr) * Math.exp((-i / sr) * 150);
  return b;
}

export function CalibrationWizard() {
  const [step, setStep] = useState<Step>("setup");
  const [mic, setMic] = useState<MicCapture | null>(null);
  const [micError, setMicError] = useState<string | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [profile, setProfile] = useState<CalibrationProfile | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [input, setInput] = useState<
    (CalibrationProfile["input"] & { f0Midi?: number | null; clipped?: boolean }) | null
  >(null);
  const [rt, setRt] = useState<RoundTripResult | null>(null);
  const [rtLevel, setRtLevel] = useState(0.25);
  const [clicks, setClicks] = useState<{
    medianMs: number | null;
    spreadMs: number | null;
    accepted: number;
  } | null>(null);
  const lastClickRec = useRef<{
    x: Float32Array;
    t0: number;
    sr: number;
    clickTimes: number[];
  } | null>(null);
  const micRef = useRef<MicCapture | null>(null);
  micRef.current = mic;

  useEffect(() => () => micRef.current?.close(), []);

  const openMic = async (deviceId: string | null) => {
    micRef.current?.close();
    setMic(null);
    setMicError(null);
    try {
      const ctx = await resumeAudio();
      const s = getSettings();
      const m = await MicCapture.open(
        ctx,
        deviceId,
        deviceId === s.inputDeviceId ? s.inputDeviceLabel : null,
      );
      if (m.info.recovered) {
        updateSettings({ inputDeviceId: m.info.deviceId, inputDeviceLabel: m.info.label });
        toast(t("mic.recovered", { label: m.info.label }));
      }
      setMic(m);
      setDevices(await listInputs());
      const existing = await loadProfile(m.info.deviceId, ctx.sampleRate, m.info.label);
      setProfile(
        existing ??
          emptyProfile(
            m.info.deviceId,
            m.info.label,
            ctx.sampleRate,
            (outputLatencyEstimate(ctx) + m.inputLatencyHint) * 1000,
            m.info.bluetooth,
          ),
      );
    } catch (e) {
      setMicError(e instanceof MicError ? e.kind : "other");
    }
  };

  const patch = (p: Partial<CalibrationProfile>) => setProfile((x) => (x ? { ...x, ...p } : x));
  const idx = STEPS.indexOf(step);
  const next = () => setStep(STEPS[Math.min(STEPS.length - 1, idx + 1)]!);
  const prev = () => setStep(STEPS[Math.max(0, idx - 1)]!);

  // ---- Step: input check ----
  const runInputCheck = async () => {
    if (!mic) return;
    setBusy(t("cal.input.silence"));
    const silence = await recordWhile(mic, 3);
    setBusy(t("cal.input.sing"));
    const sung = await recordWhile(mic, 4);
    setBusy(null);
    const floor = noiseFloorDb(silence.x, silence.sr, 0.2, 2.9);
    let peak = 0;
    let clipped = false;
    for (const v of sung.x) {
      const a = Math.abs(v);
      if (a > peak) peak = a;
      if (a > 0.985) clipped = true;
    }
    const frames = detectAll(
      new HarmonicDetector({ sampleRate: sung.sr, minHz: 60, maxHz: 1100 }),
      sung.x,
    );
    const voiced = frames.filter(
      (f) => f.f0Hz !== null && f.confidence >= 0.5 && f.rmsDb > floor + 12,
    );
    const res = {
      noiseFloorDb: floor,
      peakDb: 20 * Math.log10(peak + 1e-9),
      voicedShare: frames.length ? voiced.length / frames.length : 0,
      medianConfidence: voiced.length ? median(voiced.map((f) => f.confidence)) : 0,
      f0Midi: voiced.length ? hzToMidi(median(voiced.map((f) => f.f0Hz!))) : null,
      clipped,
    };
    setInput(res);
    patch({
      input: {
        noiseFloorDb: res.noiseFloorDb,
        peakDb: res.peakDb,
        voicedShare: res.voicedShare,
        medianConfidence: res.medianConfidence,
      },
    });
  };

  // ---- Step: round trip ----
  const runRoundTrip = async () => {
    if (!mic) return;
    setBusy(t("cal.rt.measuring"));
    const ctx = mic.ctx;
    const chirp = makeChirp(ctx.sampleRate);
    const buf = ctx.createBuffer(1, chirp.length, ctx.sampleRate);
    buf.copyToChannel(chirp as Float32Array<ArrayBuffer>, 0);
    const times: number[] = [];
    const rec = await recordWhile(mic, 5.6, (c) => {
      const start = c.currentTime + 0.4;
      for (let k = 0; k < 8; k++) {
        const at = start + k * 0.6;
        times.push(at);
        playBuffer(c, buf, at, rtLevel);
      }
    });
    setBusy(null);
    const emitted = times.map((c) => (c - rec.t0) * rec.sr);
    const r = measureRoundTrip(rec.x, rec.sr, chirp, emitted);
    setRt(r);
    if (r.medianMs !== null) {
      patch({
        roundTrip: {
          ms: r.medianMs,
          spreadMs: r.spreadMs ?? 0,
          accepted: r.accepted,
          total: r.total,
        },
      });
    } else if (rtLevel < 0.5) {
      setRtLevel(0.5);
    }
  };

  // ---- Step: click sync ----
  const runClicks = async () => {
    if (!mic || !profile) return;
    setBusy(t("cal.clicks.go"));
    const ctx = mic.ctx;
    const cb = clickBuffer(ctx);
    const clickTimes: number[] = [];
    const interval = 60 / 90;
    const rec = await recordWhile(mic, 2 * 8 * interval + 1.6, (c) => {
      const start = c.currentTime + 0.6;
      for (let k = 0; k < 16; k++) {
        const at = start + k * interval + (k >= 8 ? interval : 0);
        clickTimes.push(at);
        playBuffer(c, cb, at, 0.8);
      }
    });
    setBusy(null);
    const L = latencyMs({ ...profile, manualAdjustMs: 0 }) / 1000;
    const inRec = clickTimes.map((c) => c - rec.t0 + L);
    const floor = noiseFloorDb(rec.x, rec.sr, 0, 0.5);
    const r1 = analyzeClickSync(rec.x, rec.sr, inRec.slice(0, 8), floor);
    const r2 = analyzeClickSync(rec.x, rec.sr, inRec.slice(8), floor);
    const all = [...r1.offsetsMs, ...r2.offsetsMs].filter((v): v is number => v !== null);
    const res = {
      medianMs: all.length >= 4 ? median(all) : null,
      spreadMs: all.length >= 4 ? 1.4826 * median(all.map((v) => Math.abs(v - median(all)))) : null,
      accepted: all.length,
    };
    setClicks(res);
    lastClickRec.current = { ...rec, clickTimes };
    if (res.medianMs !== null)
      patch({
        singerOffset: { ms: res.medianMs, spreadMs: res.spreadMs ?? 0, accepted: res.accepted },
      });
  };

  // ---- Step: by ear ----
  const replayEar = async () => {
    const r = lastClickRec.current;
    if (!r || !profile) return;
    const ctx = await resumeAudio();
    const cb = clickBuffer(ctx);
    const voice = ctx.createBuffer(1, r.x.length, r.sr);
    voice.copyToChannel(r.x as Float32Array<ArrayBuffer>, 0);
    const start = ctx.currentTime + 0.3;
    const first = r.clickTimes[0]!;
    for (const c of r.clickTimes) playBuffer(ctx, cb, start + (c - first), 0.6);
    // Voice captured at c + L was sung against the click at c: shift it back by L.
    const L = latencyMs(profile) / 1000;
    const offset = first + L - r.t0;
    const s = ctx.createBufferSource();
    s.buffer = voice;
    const g = ctx.createGain();
    g.gain.value = 1.5;
    s.connect(g);
    g.connect(ctx.destination);
    if (offset >= 0) s.start(start, offset);
    else s.start(start - offset, 0);
  };

  const finish = async () => {
    if (!profile) return;
    const p = { ...profile, createdAt: Date.now() };
    await saveProfile(p);
    if (mic) updateSettings({ inputDeviceId: mic.info.deviceId, inputDeviceLabel: mic.info.label });
    setProfile(p);
    setStep("summary");
  };

  return (
    <div className="screen calibration">
      <h1>{t("cal.title")}</h1>
      <ol className="stepper" aria-label={t("cal.steps")}>
        {STEPS.map((s, i) => (
          <li
            key={s}
            aria-current={s === step ? "step" : undefined}
            className={i < idx ? "done" : ""}
          >
            {t(`cal.step.${s}`)}
          </li>
        ))}
      </ol>
      {micError && <MicErrorBanner kind={micError} />}
      {busy && (
        <div className="card busy" role="status">
          <p className="big-text">{busy}</p>
        </div>
      )}

      {step === "setup" && (
        <section className="card">
          <p>{t("cal.setup.body")}</p>
          <ul>
            <li>{t("cal.setup.wired")}</li>
            <li>{t("cal.setup.quiet")}</li>
            <li>{t("cal.setup.volume")}</li>
          </ul>
          {!mic ? (
            <button
              className="btn big accent"
              onClick={() => void openMic(getSettings().inputDeviceId)}
            >
              {t("cal.setup.allow")}
            </button>
          ) : (
            <>
              <label>
                {t("cal.setup.device")}{" "}
                <select value={mic.info.deviceId} onChange={(e) => void openMic(e.target.value)}>
                  {devices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || t("cal.setup.unnamed")}
                    </option>
                  ))}
                </select>
              </label>
              {mic.info.missing && <MissingMicBanner />}
              <p className="small muted">{t("cal.setup.output")}</p>
              {mic.info.bluetooth && <p className="banner warn">{t("mic.bluetooth")}</p>}
              {mic.info.forcedOn.length > 0 && (
                <p className="banner">
                  {t("mic.forcedOn", {
                    list: mic.info.forcedOn.map((x) => t(`mic.flag.${x}`)).join(", "),
                  })}
                </p>
              )}
              <button className="btn big accent" onClick={next}>
                {t("common.next")}
              </button>
            </>
          )}
        </section>
      )}

      {step === "input" && (
        <section className="card">
          <p>{t("cal.input.body")}</p>
          <button className="btn big accent" disabled={!!busy} onClick={() => void runInputCheck()}>
            {t("cal.input.start")}
          </button>
          {input && (
            <ul className="results">
              <li>{t("cal.input.noise", { db: approx(input.noiseFloorDb, 1) })}</li>
              <li>{t("cal.input.peak", { db: approx(input.peakDb, 1) })}</li>
              <li>{t("cal.input.voiced", { pct: num(input.voicedShare * 100) })}</li>
              {input.f0Midi != null && (
                <li>{t("cal.input.note", { note: midiName(input.f0Midi) })}</li>
              )}
              {input.clipped && <li className="warn">{t("cal.input.clipped")}</li>}
              {input.noiseFloorDb > -45 && <li className="warn">{t("cal.input.noisy")}</li>}
              {input.peakDb < -35 && <li className="warn">{t("cal.input.quiet")}</li>}
              {input.voicedShare < 0.4 && <li className="warn">{t("cal.input.lowVoiced")}</li>}
            </ul>
          )}
          <Nav prev={prev} next={next} nextLabel={input ? t("common.next") : t("common.skip")} />
        </section>
      )}

      {step === "roundtrip" && (
        <section className="card">
          <p>{t("cal.rt.body")}</p>
          <ul>
            <li>{t("cal.rt.headset")}</li>
            <li>{t("cal.rt.speakers")}</li>
          </ul>
          <p className="small muted">{t("cal.rt.safety")}</p>
          <button className="btn big accent" disabled={!!busy} onClick={() => void runRoundTrip()}>
            {rt ? t("cal.rt.again") : t("cal.rt.start")}
          </button>
          {rt && rt.medianMs !== null && (
            <p className="result">
              {t("cal.rt.result", {
                ms: num(rt.medianMs, 1),
                spread: num(rt.spreadMs ?? 0, 1),
                n: rt.accepted,
                total: rt.total,
              })}
            </p>
          )}
          {rt && rt.medianMs === null && <p className="banner warn">{t("cal.rt.failed")}</p>}
          <p className="small muted">{t("cal.rt.note")}</p>
          <Nav
            prev={prev}
            next={next}
            nextLabel={rt?.medianMs != null ? t("common.next") : t("common.skip")}
          />
        </section>
      )}

      {step === "clicks" && (
        <section className="card">
          <p>{t("cal.clicks.body")}</p>
          <button className="btn big accent" disabled={!!busy} onClick={() => void runClicks()}>
            {clicks ? t("cal.clicks.again") : t("cal.clicks.start")}
          </button>
          {clicks && clicks.medianMs !== null && (
            <p className="result">
              {t(clicks.medianMs < 0 ? "cal.clicks.resultEarly" : "cal.clicks.resultLate", {
                ms: approx(Math.abs(clicks.medianMs), 5),
                spread: approx(clicks.spreadMs ?? 0, 5),
                n: clicks.accepted,
              })}
            </p>
          )}
          {clicks && clicks.spreadMs !== null && clicks.spreadMs > 40 && (
            <p className="banner warn">{t("cal.clicks.spread")}</p>
          )}
          {clicks && clicks.medianMs === null && (
            <p className="banner warn">{t("cal.clicks.failed")}</p>
          )}
          <p className="small muted">{t("cal.clicks.note")}</p>
          <Nav prev={prev} next={next} nextLabel={clicks ? t("common.next") : t("common.skip")} />
        </section>
      )}

      {step === "ear" && profile && (
        <section className="card">
          <p>{t("cal.ear.body")}</p>
          <button className="btn" disabled={!lastClickRec.current} onClick={() => void replayEar()}>
            {t("cal.ear.play")}
          </button>
          {!lastClickRec.current && <p className="small muted">{t("cal.ear.needClicks")}</p>}
          <label className="slider">
            {t("cal.ear.adjust", { ms: num(profile.manualAdjustMs) })}
            <input
              type="range"
              min={-150}
              max={150}
              step={5}
              value={profile.manualAdjustMs}
              onChange={(e) =>
                patch({ manualAdjustMs: Number(e.target.value), manualConfirmed: true })
              }
            />
          </label>
          <label className="toggle">
            <input
              type="checkbox"
              checked={profile.manualConfirmed}
              onChange={(e) => patch({ manualConfirmed: e.target.checked })}
            />
            {t("cal.ear.confirm")}
          </label>
          <Nav prev={prev} next={next} />
        </section>
      )}

      {step === "av" && profile && (
        <AvSync
          profile={profile}
          onChange={(ms) => patch({ avOffsetMs: ms, avSource: "manual" })}
          prev={prev}
          next={() => void finish()}
        />
      )}

      {step === "summary" && profile && (
        <section className="card">
          <h2>{t("cal.summary.title")}</h2>
          <table className="diag">
            <tbody>
              <tr>
                <th scope="row">{t("cal.summary.device")}</th>
                <td>{profile.inputLabel || "—"}</td>
              </tr>
              <tr>
                <th scope="row">{t("cal.summary.roundTrip")}</th>
                <td>
                  {profile.roundTrip
                    ? t("cal.summary.measured", {
                        ms: num(profile.roundTrip.ms, 1),
                        spread: num(profile.roundTrip.spreadMs, 1),
                      })
                    : t("cal.summary.estimated", { ms: num(profile.estimatedMs, 0) })}
                </td>
              </tr>
              <tr>
                <th scope="row">{t("cal.summary.manual")}</th>
                <td>{t("cal.summary.ms", { ms: num(profile.manualAdjustMs) })}</td>
              </tr>
              <tr>
                <th scope="row">{t("cal.summary.total")}</th>
                <td>{t("cal.summary.ms", { ms: num(latencyMs(profile), 1) })}</td>
              </tr>
              <tr>
                <th scope="row">{t("cal.summary.singer")}</th>
                <td>
                  {profile.singerOffset
                    ? t(
                        profile.singerOffset.ms < 0
                          ? "cal.summary.singerEarly"
                          : "cal.summary.singerLate",
                        { ms: approx(Math.abs(profile.singerOffset.ms), 5) },
                      )
                    : "—"}
                </td>
              </tr>
              <tr>
                <th scope="row">{t("cal.summary.av")}</th>
                <td>{t("cal.summary.ms", { ms: num(profile.avOffsetMs) })}</td>
              </tr>
            </tbody>
          </table>
          <p className="small muted">
            {t("cal.summary.saved", { date: new Date(profile.createdAt).toLocaleString("fr-FR") })}
          </p>
          <a className="btn big accent" href={href({ name: "songs" })}>
            {t("cal.summary.done")}
          </a>
        </section>
      )}
    </div>
  );
}

function Nav({
  prev,
  next,
  nextLabel,
}: {
  prev: () => void;
  next: () => void;
  nextLabel?: string;
}) {
  return (
    <div className="row spread">
      <button className="btn ghost" onClick={prev}>
        {t("common.previous")}
      </button>
      <button className="btn accent" onClick={next}>
        {nextLabel ?? t("common.next")}
      </button>
    </div>
  );
}

/** By-eye audio/visual offset: a bar flashes with each click; the slider shifts the flash (D14). */
function AvSync({
  profile,
  onChange,
  prev,
  next,
}: {
  profile: CalibrationProfile;
  onChange: (ms: number) => void;
  prev: () => void;
  next: () => void;
}) {
  const [running, setRunning] = useState(false);
  const flash = useRef<HTMLDivElement>(null);
  const offsetRef = useRef(profile.avOffsetMs);
  offsetRef.current = profile.avOffsetMs;

  useEffect(() => {
    if (!running) return;
    const ctx = getAudioContext();
    const cb = clickBuffer(ctx);
    const interval = 60 / 80;
    const start = ctx.currentTime + 0.3;
    const clicks: number[] = [];
    const sources: AudioBufferSourceNode[] = [];
    for (let k = 0; k < 40; k++) {
      clicks.push(start + k * interval);
      sources.push(playBuffer(ctx, cb, start + k * interval, 0.7));
    }
    let raf = 0;
    const loop = () => {
      const heard = heardContextTime(ctx) - offsetRef.current / 1000;
      const on = clicks.some((c) => heard >= c && heard < c + 0.08);
      if (flash.current) flash.current.style.opacity = on ? "1" : "0.08";
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      for (const s of sources) {
        try {
          s.stop();
        } catch {
          // ignore
        }
      }
    };
  }, [running]);

  return (
    <section className="card">
      <p>{t("cal.av.body")}</p>
      <div className="av-flash" ref={flash} aria-hidden="true" />
      <button className="btn" onClick={() => setRunning((x) => !x)}>
        {running ? t("cal.av.stop") : t("cal.av.start")}
      </button>
      <label className="slider">
        {t("cal.av.adjust", { ms: num(profile.avOffsetMs) })}
        <input
          type="range"
          min={-150}
          max={150}
          step={5}
          value={profile.avOffsetMs}
          onChange={(e) => onChange(Number(e.target.value))}
        />
      </label>
      <div className="row spread">
        <button className="btn ghost" onClick={prev}>
          {t("common.previous")}
        </button>
        <button className="btn accent" onClick={next}>
          {t("cal.av.save")}
        </button>
      </div>
    </section>
  );
}
