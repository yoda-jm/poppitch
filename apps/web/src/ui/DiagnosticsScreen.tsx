import { useState } from "react";
import { getAudioContext } from "../audio/context";
import { t } from "../i18n/i18n";

interface Row {
  k: string;
  v: string;
}

export function DiagnosticsScreen() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const run = async () => {
    const ctx = getAudioContext();
    await ctx.resume();
    const nav = navigator as Navigator & { audioSession?: unknown; wakeLock?: unknown };
    const ol = (ctx as AudioContext & { outputLatency?: number }).outputLatency;
    setRows([
      { k: t("diag.secure"), v: window.isSecureContext ? t("common.yes") : t("common.no") },
      { k: t("diag.sampleRate"), v: `${ctx.sampleRate} Hz` },
      { k: "baseLatency", v: `${((ctx.baseLatency || 0) * 1000).toFixed(1)} ms` },
      {
        k: "outputLatency",
        v: typeof ol === "number" ? `${(ol * 1000).toFixed(1)} ms` : t("diag.unavailable"),
      },
      { k: "AudioWorklet", v: "audioWorklet" in ctx ? t("common.yes") : t("common.no") },
      {
        k: "getUserMedia",
        v:
          typeof navigator.mediaDevices?.getUserMedia === "function"
            ? t("common.yes")
            : t("common.no"),
      },
      { k: "Wake Lock", v: nav.wakeLock ? t("common.yes") : t("common.no") },
      { k: "navigator.audioSession", v: nav.audioSession ? t("common.yes") : t("common.no") },
      {
        k: "setSinkId",
        v: "setSinkId" in AudioContext.prototype ? t("common.yes") : t("common.no"),
      },
      {
        k: "getOutputTimestamp",
        v: typeof ctx.getOutputTimestamp === "function" ? t("common.yes") : t("common.no"),
      },
      {
        k: "SharedArrayBuffer",
        v:
          typeof SharedArrayBuffer !== "undefined" && crossOriginIsolated
            ? t("common.yes")
            : t("common.no"),
      },
      { k: "User agent", v: navigator.userAgent },
    ]);
  };
  return (
    <div className="screen">
      <h1>{t("diag.title")}</h1>
      <p className="muted">{t("diag.intro")}</p>
      <button className="btn" onClick={() => void run()}>
        {t("diag.run")}
      </button>
      {rows && (
        <table className="diag">
          <tbody>
            {rows.map((r) => (
              <tr key={r.k}>
                <th scope="row">{r.k}</th>
                <td>{r.v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
