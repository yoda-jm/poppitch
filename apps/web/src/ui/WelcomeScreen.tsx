import { navigate } from "../app/router";
import { updateSettings } from "../app/settings";
import { getBranding } from "../app/config";
import { t } from "../i18n/i18n";

export function WelcomeScreen() {
  const finish = (to: "calibration" | "songs") => {
    updateSettings({ welcomed: true });
    navigate({ name: to });
  };
  return (
    <div className="screen welcome">
      <h1>{t("welcome.title", { app: getBranding().appName })}</h1>
      <p className="lead">{t("welcome.lead")}</p>
      <ol className="steps">
        <li>
          <strong>{t("welcome.headphonesTitle")}</strong> {t("welcome.headphonesBody")}
        </li>
        <li>
          <strong>{t("welcome.micTitle")}</strong> {t("welcome.micBody")}
        </li>
        <li>
          <strong>{t("welcome.calibrationTitle")}</strong> {t("welcome.calibrationBody")}
        </li>
        <li>
          <strong>{t("welcome.privacyTitle")}</strong> {t("welcome.privacyBody")}
        </li>
      </ol>
      <div className="row wrap">
        <button className="btn big accent" onClick={() => finish("calibration")}>
          {t("welcome.calibrate")}
        </button>
        <button className="btn big ghost" onClick={() => finish("songs")}>
          {t("welcome.later")}
        </button>
      </div>
    </div>
  );
}
