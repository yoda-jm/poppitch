import { useEffect, useRef, useState } from "react";
import { getBranding } from "../app/config";
import { session } from "../app/session";
import { t } from "../i18n/i18n";
import { LangSwitch } from "./LangSwitch";

/** Whether the server can send admin links by e-mail (asked once per page load). */
let options: Promise<boolean> | null = null;
export function useMagicLink(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    options ??= session.authOptions().then(
      (r) => r.magicLink,
      () => false,
    );
    void options.then(setOn);
  }, []);
  return on;
}

/**
 * "Send me an admin link": one click for an admin name (the server knows its address), else an
 * address to type (only admins' addresses get a link; the answer is the same for any address).
 */
export function AdminLinkAsk({ singerId }: { singerId?: string }) {
  const [email, setEmail] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const r = await session.adminLink(singerId ? { singerId } : { email });
      setMsg(r.sentTo ? t("adminLink.sentTo", { to: r.sentTo }) : t("adminLink.sentMaybe"));
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="admin-link">
      {!singerId && (
        <label>
          {t("adminLink.email")}
          <input
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
      )}
      <button
        type="button"
        className="btn"
        disabled={busy || (!singerId && !email.includes("@"))}
        onClick={() => void send()}
      >
        {busy ? t("adminLink.sending") : t("adminLink.ask")}
      </button>
      {msg && <p className="muted small">{msg}</p>}
      {err && (
        <p className="error-text" role="alert">
          {err}
        </p>
      )}
    </div>
  );
}

/** The token of an admin link in the address (#/admin-link/<token>), if any. */
export function adminLinkToken(): string | null {
  return /^#\/admin-link\/([A-Za-z0-9_-]+)/.exec(location.hash)?.[1] ?? null;
}

/** #/admin-link/<token>: the link from the e-mail makes this browser's session admin. */
export function AdminLinkRedeem({ token, onDone }: { token: string; onDone: () => void }) {
  const [err, setErr] = useState("");
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    session.redeemAdminLink(token).then(
      () => {
        location.replace("#/admin"); // the token leaves the address bar and the history
        onDone();
      },
      (x: Error) => setErr(x.message),
    );
  }, [token, onDone]);
  return (
    <div className="screen center login">
      <LangSwitch className="corner" />
      <div className="brand big">{getBranding().appName}</div>
      {err ? (
        <div className="card form">
          <p className="error-text" role="alert">
            {err}
          </p>
          <button
            className="btn"
            onClick={() => {
              location.replace("#/");
              onDone();
            }}
          >
            {t("adminLink.continue")}
          </button>
        </div>
      ) : (
        <p className="muted">{t("adminLink.opening")}</p>
      )}
    </div>
  );
}
