import { useEffect, useMemo, useState } from "react";
import { groupOf, type Index, type IndexEntry, type SongSettingsMap } from "@poppitch/schema";
import { fetchIndex, songSettings } from "../audio/loader";
import { navigate } from "../app/router";
import { useSettings } from "../app/settings";
import { num, t } from "../i18n/i18n";

function duration(s: number): string {
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return `${m}:${String(r).padStart(2, "0")}`;
}

export function SongsScreen() {
  const [index, setIndex] = useState<Index | null>(null);
  const [settings_, setSettings] = useState<SongSettingsMap>({});
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const settings = useSettings();

  useEffect(() => {
    // Fresh settings: an admin may have just changed them.
    songSettings(true)
      .then((s) => {
        setSettings(s);
        return fetchIndex();
      })
      .then(setIndex)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  /** The list: a song alone, or the versions of one song under their group name. */
  const rows = useMemo(() => {
    const fold = (x: string) => x.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
    const all = index?.songs ?? [];
    const byGroup = new Map<string, IndexEntry[]>();
    for (const s of all) {
      const g = fold(groupOf(s.title, settings_[s.id]));
      if (g) byGroup.set(g, [...(byGroup.get(g) ?? []), s]);
    }
    const q = fold(query);
    const out: { key: string; name: string; songs: IndexEntry[] }[] = [];
    const seen = new Set<string>();
    for (const s of all) {
      const g = fold(groupOf(s.title, settings_[s.id]));
      const members = g ? byGroup.get(g)! : [s];
      if (members.length > 1) {
        if (seen.has(g)) continue;
        seen.add(g);
        const hits = members.filter((m) => fold(m.title).includes(q));
        const name = groupOf(members[0]!.title, settings_[members[0]!.id]);
        if (hits.length || fold(name).includes(q))
          out.push({ key: `g:${g}`, name, songs: hits.length ? hits : members });
      } else if (fold(s.title).includes(q)) out.push({ key: s.id, name: s.title, songs: [s] });
    }
    return out;
  }, [index, query, settings_]);

  if (error) {
    return (
      <div className="screen">
        <div className="card error" role="alert">
          <h2>{t("songs.error")}</h2>
          <p className="small">{error}</p>
        </div>
      </div>
    );
  }
  if (!index) return <div className="screen center">{t("common.loading")}</div>;
  if (!index.songs.length) {
    return (
      <div className="screen">
        <div className="card">
          <h2>{t("songs.emptyTitle")}</h2>
          <p>{t("songs.emptyBody")}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="screen">
      <h1>{t("songs.title")}</h1>
      <input
        className="search"
        type="search"
        placeholder={t("songs.search")}
        aria-label={t("songs.search")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <ul className="song-list">
        {rows.map((row) => {
          const recent = row.songs.some((s) => s.id === settings.lastSongId);
          const isOpen = open === row.key || (recent && open === null);
          const group = row.songs.length > 1;
          const parts = (s: IndexEntry) => {
            const last = settings.lastPartBySong[s.id];
            return (
              <div className="row wrap">
                {s.parts
                  .filter((p) => p.singable)
                  .map((p) => (
                    <button
                      key={p.id}
                      className={`btn${last === p.id ? " accent" : ""}`}
                      onClick={() => navigate({ name: "practice", songId: s.id, partId: p.id })}
                    >
                      {p.label}
                    </button>
                  ))}
              </div>
            );
          };
          const meta = (s: IndexEntry) =>
            t("songs.meta", {
              n: s.parts.filter((p) => p.singable).length,
              d: duration(s.durationSeconds),
              mb: num(s.downloadBytes / 1e6, 0),
            });
          return (
            <li key={row.key} className={`song card${recent ? " recent" : ""}`}>
              <button
                className="song-head"
                aria-expanded={isOpen}
                onClick={() => setOpen(isOpen ? "" : row.key)}
              >
                <span className="song-name">{row.name}</span>
                <span className="muted small">
                  {group ? t("songs.versions", { n: row.songs.length }) : meta(row.songs[0]!)}
                </span>
              </button>
              {isOpen && (
                <div className="parts">
                  {group ? (
                    <ul className="plain versions">
                      {row.songs.map((s) => (
                        <li key={s.id}>
                          <p className="version-name">
                            {s.title} <span className="muted small">{meta(s)}</span>
                          </p>
                          {parts(s)}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <>
                      <p className="small muted">{t("songs.pickPart")}</p>
                      {parts(row.songs[0]!)}
                    </>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
