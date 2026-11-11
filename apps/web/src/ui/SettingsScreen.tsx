import { useEffect, useState } from "react";
import { href } from "../app/router";
import { resetSettings, updateSettings, useSettings } from "../app/settings";
import {
  deleteProfile,
  latencyMs,
  listProfiles,
  type CalibrationProfile,
} from "../calibration/profile";
import { deleteAllData, storageEstimate } from "../storage/db";
import { num, t } from "../i18n/i18n";

export function SettingsScreen() {
  const s = useSettings();
  const [profiles, setProfiles] = useState<CalibrationProfile[]>([]);
  const [usage, setUsage] = useState<{ usage: number; quota: number } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState(false);
  useEffect(() => {
    void listProfiles().then(setProfiles);
    void storageEstimate().then(setUsage);
  }, []);
  return (
    <div className="screen">
      <h1>{t("settings.title")}</h1>
      <section className="card">
        <h2>{t("settings.analysis")}</h2>
        <label>
          {t("settings.strictness")}{" "}
          <select
            value={s.strictness}
            onChange={(e) => updateSettings({ strictness: e.target.value as typeof s.strictness })}
          >
            <option value="relaxed">{t("settings.relaxed")}</option>
            <option value="normal">{t("settings.normal")}</option>
            <option value="demanding">{t("settings.demanding")}</option>
          </select>
        </label>
        <p className="small muted">{t("settings.strictnessHelp")}</p>
      </section>
      <section className="card">
        <h2>{t("settings.privacy")}</h2>
        <p className="small">{t("settings.privacyBody")}</p>
        <label className="toggle">
          <input
            type="checkbox"
            checked={s.keepTakeAudio}
            onChange={(e) => updateSettings({ keepTakeAudio: e.target.checked })}
          />
          {t("settings.keepAudio")}
        </label>
        <p className="small muted">{t("settings.keepAudioHelp")}</p>
        {usage && (
          <p className="small">
            {t("settings.usage", {
              mb: num(usage.usage / 1e6, 1),
              quota: num(usage.quota / 1e6, 0),
            })}
          </p>
        )}
      </section>
      <section className="card">
        <h2>{t("settings.calibrations")}</h2>
        {profiles.length === 0 && <p className="muted">{t("settings.noProfiles")}</p>}
        <ul className="plain">
          {profiles.map((p) => (
            <li key={p.id} className="row spread">
              <span>
                {p.inputLabel || t("cal.setup.unnamed")} · {p.browser} ·{" "}
                {t("cal.summary.ms", { ms: num(latencyMs(p), 0) })}{" "}
                <span className="muted small">
                  ({p.roundTrip ? t("settings.measured") : t("settings.estimated")})
                </span>
              </span>
              <button
                className="btn small ghost"
                onClick={() =>
                  void deleteProfile(p.id).then(() => listProfiles().then(setProfiles))
                }
              >
                {t("common.delete")}
              </button>
            </li>
          ))}
        </ul>
        <a className="btn" href={href({ name: "calibration" })}>
          {t("settings.recalibrate")}
        </a>
      </section>
      <section className="card">
        <h2>{t("settings.data")}</h2>
        {!confirm ? (
          <button className="btn danger" onClick={() => setConfirm(true)}>
            {t("settings.deleteAll")}
          </button>
        ) : (
          <div className="row wrap">
            <span>{t("settings.deleteAllConfirm")}</span>
            <button
              className="btn danger"
              onClick={() =>
                void deleteAllData().then(() => {
                  resetSettings();
                  setProfiles([]);
                  setConfirm(false);
                  setDone(true);
                })
              }
            >
              {t("common.confirm")}
            </button>
            <button className="btn ghost" onClick={() => setConfirm(false)}>
              {t("common.cancel")}
            </button>
          </div>
        )}
        {done && <p role="status">{t("settings.deleted")}</p>}
      </section>
      <p>
        <a href={href({ name: "diagnostics" })}>{t("diag.title")}</a> ·{" "}
        <a href={href({ name: "welcome" })}>{t("settings.intro")}</a>
      </p>
    </div>
  );
}
