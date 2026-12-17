import { PasswordInput } from "./PasswordInput";
import { useCallback, useEffect, useState } from "react";
import { session, useSession, type Singer } from "../app/session";
import { t } from "../i18n/i18n";
import { AdminLinkAsk, useMagicLink } from "./AdminLink";

/** Admins: the list of names singers pick from. Others: the admin password form. */
export function AdminScreen() {
  const me = useSession();
  const admin = !!me && typeof me === "object" && me.admin;
  return (
    <div className="screen admin">
      <h1>{t("admin.title")}</h1>
      {admin ? <Names /> : <Elevate />}
    </div>
  );
}

function Elevate() {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const me = useSession();
  const magic = useMagicLink();
  const singer = me && typeof me === "object" ? me.singer : null;
  return (
    <>
      {magic && (
        <div className="card form">
          <AdminLinkAsk singerId={singer?.admin ? singer.id : undefined} />
        </div>
      )}
      {magic && <p className="muted small">{t("adminLink.orPassword")}</p>}
      <PasswordForm pw={pw} setPw={setPw} err={err} setErr={setErr} />
    </>
  );
}

function PasswordForm({
  pw,
  setPw,
  err,
  setErr,
}: {
  pw: string;
  setPw: (s: string) => void;
  err: string;
  setErr: (s: string) => void;
}) {
  return (
    <form
      className="card form"
      onSubmit={async (e) => {
        e.preventDefault();
        setErr("");
        try {
          await session.elevate(pw);
        } catch (x) {
          setErr((x as Error).message);
        }
      }}
    >
      <label>
        {t("login.adminPasswordShort")}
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
      <button className="btn accent" disabled={!pw}>
        {t("login.enter")}
      </button>
    </form>
  );
}

function Names() {
  const [singers, setSingers] = useState<Singer[]>([]);
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    try {
      setSingers(await session.singers());
    } catch (x) {
      setErr((x as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const act = async (f: () => Promise<unknown>) => {
    setErr("");
    try {
      await f();
      await load();
    } catch (x) {
      setErr((x as Error).message);
    }
  };
  return (
    <section className="card">
      <h2>{t("admin.names")}</h2>
      <p className="muted small">{t("admin.namesHelp")}</p>
      <ul className="plain names">
        {singers.map((s) => (
          <li key={s.id} className="row">
            <input
              type="color"
              value={s.color}
              title={t("admin.color")}
              aria-label={t("admin.colorOf", { name: s.name })}
              onChange={(e) => {
                const color = e.target.value;
                setSingers((l) => l.map((x) => (x.id === s.id ? { ...x, color } : x)));
                void session.patchSinger(s.id, { color }).catch((x: Error) => setErr(x.message));
              }}
            />
            <span className="name-label">{s.name}</span>
            <label className="row nowrap small" title={t("admin.isAdminHelp")}>
              <input
                type="checkbox"
                checked={s.admin}
                onChange={(e) =>
                  void act(() => session.patchSinger(s.id, { admin: e.target.checked }))
                }
              />
              {t("admin.isAdmin")}
            </label>
            <button
              className="btn small"
              onClick={() => {
                const n = window.prompt(t("admin.newName"), s.name);
                if (n && n.trim() !== s.name)
                  void act(() => session.patchSinger(s.id, { name: n }));
              }}
            >
              {t("admin.rename")}
            </button>
            <button
              className="btn small danger"
              onClick={() => {
                if (window.confirm(t("admin.deleteConfirm", { name: s.name })))
                  void act(() => session.deleteSinger(s.id));
              }}
            >
              {t("admin.delete")}
            </button>
          </li>
        ))}
      </ul>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            await session.addSinger(name.trim());
            setName("");
          });
        }}
      >
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t("admin.newNamePlaceholder")}
          aria-label={t("admin.newNamePlaceholder")}
          maxLength={40}
        />
        <button className="btn accent" disabled={name.trim().length < 2}>
          {t("admin.add")}
        </button>
      </form>
      {err && (
        <p className="error-text" role="alert">
          {err}
        </p>
      )}
    </section>
  );
}
