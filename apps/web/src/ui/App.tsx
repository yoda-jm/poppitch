import { useEffect } from "react";
import { getBranding } from "../app/config";
import { href, navigate, useRoute, type Route } from "../app/router";
import { getSettings } from "../app/settings";
import { t } from "../i18n/i18n";
import { CalibrationWizard } from "./calibration/CalibrationWizard";
import { DiagnosticsScreen } from "./DiagnosticsScreen";
import { PracticeScreen } from "./practice/PracticeScreen";
import { SettingsScreen } from "./SettingsScreen";
import { SongsScreen } from "./SongsScreen";
import { CompareScreen, TakeScreen, TakesScreen } from "./takes/TakesScreens";
import { WelcomeScreen } from "./WelcomeScreen";

const NAV: { route: Route; key: string; icon: string }[] = [
  { route: { name: "songs" }, key: "nav.songs", icon: "♪" },
  { route: { name: "takes" }, key: "nav.takes", icon: "◷" },
  { route: { name: "calibration" }, key: "nav.calibration", icon: "◎" },
  { route: { name: "settings" }, key: "nav.settings", icon: "⚙" },
];

function screen(r: Route) {
  switch (r.name) {
    case "songs":
      return <SongsScreen />;
    case "practice":
      return <PracticeScreen key={`${r.songId}/${r.partId}`} songId={r.songId} partId={r.partId} />;
    case "takes":
      return <TakesScreen />;
    case "take":
      return <TakeScreen takeId={r.takeId} />;
    case "compare":
      return <CompareScreen a={r.a} b={r.b} />;
    case "settings":
      return <SettingsScreen />;
    case "calibration":
      return <CalibrationWizard />;
    case "diagnostics":
      return <DiagnosticsScreen />;
    case "welcome":
      return <WelcomeScreen />;
  }
}

export function App() {
  const route = useRoute();
  useEffect(() => {
    if (!getSettings().welcomed && route.name === "songs") navigate({ name: "welcome" });
  }, [route.name]);
  const active =
    route.name === "practice"
      ? "songs"
      : route.name === "take" || route.name === "compare"
        ? "takes"
        : route.name;
  return (
    <div className={`app route-${route.name}`}>
      {route.name !== "practice" && (
        <header className="app-head">
          <a className="brand" href={href({ name: "songs" })}>
            {getBranding().appName}
          </a>
        </header>
      )}
      <main>{screen(route)}</main>
      <nav className="bottom-nav" aria-label={t("nav.label")}>
        {NAV.map((n) => (
          <a
            key={n.key}
            href={href(n.route)}
            aria-current={active === n.route.name ? "page" : undefined}
          >
            <span aria-hidden="true">{n.icon}</span>
            <span>{t(n.key)}</span>
          </a>
        ))}
      </nav>
    </div>
  );
}
