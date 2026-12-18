import { useEffect, useState } from "react";
import { refreshSession, session, useSession } from "../app/session";
import { getBranding } from "../app/config";
import { href, navigate, useRoute, type Route } from "../app/router";
import { getSettings } from "../app/settings";
import { t } from "../i18n/i18n";
import { LangSwitch } from "./LangSwitch";
import { AdminLinkRedeem, adminLinkToken } from "./AdminLink";
import { CalibrationWizard } from "./calibration/CalibrationWizard";
import { DiagnosticsScreen } from "./DiagnosticsScreen";
import { PracticeScreen } from "./practice/PracticeScreen";
import { SettingsScreen } from "./SettingsScreen";
import { SongsScreen } from "./SongsScreen";
import { CompareScreen, TakeScreen, TakesScreen } from "./takes/TakesScreens";
import { WelcomeScreen } from "./WelcomeScreen";
import { AdminScreen } from "./AdminScreen";
import { LoginScreen, NamePickerScreen } from "./LoginScreens";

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
    case "admin":
      return <AdminScreen />;
  }
}

/** The app behind the choir's login: group password, then pick your name (I09-R1). */
export function App() {
  const me = useSession();
  const route = useRoute();
  const [linkToken, setLinkToken] = useState(adminLinkToken);
  useEffect(() => {
    if (!linkToken) void refreshSession();
  }, [linkToken]);
  if (linkToken) return <AdminLinkRedeem token={linkToken} onDone={() => setLinkToken(null)} />;
  if (me === null)
    return (
      <div className="screen center">
        <p className="muted">{t("login.loading")}</p>
      </div>
    );
  if (me === "offline")
    return (
      <div className="screen center">
        <p className="card error">{t("login.offline")}</p>
        <button className="btn" onClick={() => void refreshSession()}>
          {t("login.retry")}
        </button>
      </div>
    );
  if (me === "out") return <LoginScreen />;
  if (!me.singer && !(me.admin && route.name === "admin")) return <NamePickerScreen me={me} />;
  return <Shell admin={me.admin || !!me.singer?.admin} name={me.singer?.name ?? null} />;
}

function Shell({ admin, name }: { admin: boolean; name: string | null }) {
  const route = useRoute();
  useEffect(() => {
    if (!getSettings().welcomed && route.name === "songs") navigate({ name: "welcome" });
  }, [route.name]);
  const nav = admin
    ? [...NAV, { route: { name: "admin" } as Route, key: "nav.admin", icon: "★" }]
    : NAV;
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
          <button
            className="who"
            title={t("login.changeName")}
            onClick={() => void session.forgetSinger()}
          >
            {`${name ?? "?"} ▾`}
          </button>
          <LangSwitch />
        </header>
      )}
      <main>{screen(route)}</main>
      <nav className="bottom-nav" aria-label={t("nav.label")}>
        {nav.map((n) => (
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
