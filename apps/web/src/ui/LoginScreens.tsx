import { PasswordInput } from "./PasswordInput";
import { useEffect, useState } from "react";
import { getBranding } from "../app/config";
import { session, type Me, type Singer } from "../app/session";
import { t } from "../i18n/i18n";
import { LangSwitch } from "./LangSwitch";
import { AdminLinkAsk, useMagicLink } from "./AdminLink";

/** Group password (the admin password works too, and opens the session as admin). */
export function LoginScreen() {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const magic = useMagicLink();
  return (
    <div className="screen center login">
      <LangSwitch className="corner" />
      <div className="brand big">{getBranding().appName}</div>
      <p className="muted">{t("login.tagline")}</p>
      <form
        className="card form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr("");
          try {
            await session.login(pw);
          } catch (x) {
            setErr((x as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          {t("login.password")}
          <PasswordInput
            autoComplete="current-password"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            autoFocus
          />
        </label>
        {err && (
          <p className="error-text" role="alert">
            {err}
          </p>
        )}
        <button className="btn accent" disabled={busy || !pw}>
          {t("login.enter")}
        </button>
      </form>
      {magic && (
        <details className="card form">
          <summary className="muted">{t("adminLink.loginSummary")}</summary>
          <AdminLinkAsk />
        </details>
      )}
    </div>
  );
}

/** Pick your name in the list; an admin's name may give the admin password. */
export function NamePickerScreen({ me }: { me: Me }) {
  const [singers, setSingers] = useState<Singer[] | null>(null);
  const [id, setId] = useState("");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    session.singers().then(setSingers, (e: Error) => setErr(e.message));
  }, []);
  const chosen = singers?.find((s) => s.id === id);
  const needPw = !!chosen?.admin && !me.admin;
  const magic = useMagicLink();
  return (
    <div className="screen center login">
      <LangSwitch className="corner" />
      <h1>{t("login.who")}</h1>
      <form
        className="card form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr("");
          try {
            await session.pickSinger(id, needPw && pw ? pw : undefined);
          } catch (x) {
            setErr((x as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          {t("login.name")}
          <span className="row nowrap">
            <span
              className="swatch"
              aria-hidden="true"
              style={{ background: chosen?.color ?? "transparent" }}
            />
            <select value={id} onChange={(e) => setId(e.target.value)} autoFocus>
              <option value="">{t("login.choose")}</option>
              {(singers ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </span>
        </label>
        {needPw && magic && (
          <div className="admin-choice">
            <span className="muted small">{t("adminLink.pickerHelp", { name: chosen.name })}</span>
            <AdminLinkAsk singerId={chosen.id} />
            <details>
              <summary className="muted small">{t("adminLink.orPassword")}</summary>
              <PasswordInput
                autoComplete="current-password"
                value={pw}
                onChange={(e) => setPw(e.target.value)}
              />
            </details>
          </div>
        )}
        {needPw && !magic && (
          <label>
            {t("login.adminPassword")}
            <PasswordInput
              autoComplete="current-password"
              value={pw}
              onChange={(e) => setPw(e.target.value)}
            />
            <span className="muted small">
              {t("login.adminPasswordHelp", { name: chosen.name })}
            </span>
          </label>
        )}
        {err && (
          <p className="error-text" role="alert">
            {err}
          </p>
        )}
        <button className="btn accent" disabled={!id || busy}>
          {t("login.itsMe")}
        </button>
        <p className="muted small">{t("login.notListed")}</p>
      </form>
      {me.admin && (
        <a className="btn ghost" href="#/admin">
          {t("nav.admin")}
        </a>
      )}
      <button className="btn ghost small" onClick={() => void session.logout()}>
        {t("login.logout")}
      </button>
    </div>
  );
}
