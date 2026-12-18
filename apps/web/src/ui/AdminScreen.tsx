import { PasswordInput } from "./PasswordInput";
import { useCallback, useEffect, useState } from "react";
import { autoGroup, type Index, type Manifest, type SongSettings } from "@poppitch/schema";
import { fetchIndex, fetchManifest, songSettings } from "../audio/loader";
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
      {admin ? (
        <>
          <Names />
          <Songs />
        </>
      ) : (
        <Elevate />
      )}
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

/** Per song: its group in the list, and per part a label and whether it is sung. */
function Songs() {
  const [index, setIndex] = useState<Index | null>(null);
  const [id, setId] = useState("");
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [draft, setDraft] = useState<SongSettings>({});
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => {
    fetchIndex()
      .then(setIndex)
      .catch((x: Error) => setErr(x.message));
  }, []);
  useEffect(() => {
    setManifest(null);
    setMsg("");
    if (!id) return;
    void Promise.all([fetchManifest(id, undefined, true), songSettings(true)])
      .then(([m, all]) => {
        setManifest(m);
        setDraft(all[id] ?? {});
      })
      .catch((x: Error) => setErr(x.message));
  }, [id]);
  const part = (pid: string) => draft.parts?.[pid] ?? {};
  const setPart = (pid: string, patch: { label?: string; singable?: boolean }) =>
    setDraft((d) => ({ ...d, parts: { ...d.parts, [pid]: { ...d.parts?.[pid], ...patch } } }));
  const alone = draft.group !== undefined && draft.group.trim() === "";
  const save = async () => {
    setErr("");
    setMsg("");
    try {
      const parts = Object.fromEntries(
        Object.entries(draft.parts ?? {}).map(([k, v]) => {
          const p = manifest?.parts.find((x) => x.id === k);
          return [
            k,
            {
              label: v.label?.trim() && v.label.trim() !== p?.label ? v.label.trim() : undefined,
              singable:
                v.singable !== undefined && v.singable !== p?.singable ? v.singable : undefined,
            },
          ];
        }),
      );
      await session.putSongSettings(id, { group: draft.group, parts });
      await songSettings(true);
      setMsg(t("admin.songs.saved"));
    } catch (x) {
      setErr((x as Error).message);
    }
  };
  const title = index?.songs.find((s) => s.id === id)?.title ?? "";
  return (
    <section className="card">
      <h2>{t("admin.songs.title")}</h2>
      <p className="muted small">{t("admin.songs.help")}</p>
      <select value={id} onChange={(e) => setId(e.target.value)} aria-label={t("admin.songs.pick")}>
        <option value="">{t("admin.songs.pick")}</option>
        {index?.songs.map((s) => (
          <option key={s.id} value={s.id}>
            {s.title}
          </option>
        ))}
      </select>
      {manifest && (
        <div className="song-settings">
          <label className="row wrap">
            {t("admin.songs.group")}
            <input
              value={alone ? "" : (draft.group ?? "")}
              placeholder={autoGroup(title)}
              disabled={alone}
              maxLength={80}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  group: e.target.value === "" ? undefined : e.target.value,
                }))
              }
            />
          </label>
          <label className="row nowrap small">
            <input
              type="checkbox"
              checked={alone}
              onChange={(e) =>
                setDraft((d) => ({ ...d, group: e.target.checked ? "" : undefined }))
              }
            />
            {t("admin.songs.alone")}
          </label>
          <table className="parts-table">
            <thead>
              <tr>
                <th>{t("admin.songs.part")}</th>
                <th>{t("admin.songs.label")}</th>
                <th>{t("admin.songs.sung")}</th>
              </tr>
            </thead>
            <tbody>
              {manifest.parts.map((p) => {
                const sung = part(p.id).singable ?? p.singable;
                return (
                  <tr key={p.id}>
                    <td className="small">{p.sourceName || p.label}</td>
                    <td>
                      <input
                        value={part(p.id).label ?? ""}
                        placeholder={p.label}
                        maxLength={60}
                        aria-label={t("admin.songs.labelOf", { name: p.label })}
                        onChange={(e) => setPart(p.id, { label: e.target.value })}
                      />
                    </td>
                    <td className="small">
                      <label className="row nowrap">
                        <input
                          type="checkbox"
                          checked={sung}
                          aria-label={t("admin.songs.sungOf", { name: p.label })}
                          onChange={(e) => setPart(p.id, { singable: e.target.checked })}
                        />
                        {sung && !p.audio && (
                          <span className="muted">{t("admin.songs.nextImport")}</span>
                        )}
                      </label>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <button className="btn accent" onClick={() => void save()}>
            {t("admin.songs.save")}
          </button>
          {msg && (
            <p className="small" role="status">
              {msg}
            </p>
          )}
        </div>
      )}
      {err && (
        <p className="error-text" role="alert">
          {err}
        </p>
      )}
    </section>
  );
}
