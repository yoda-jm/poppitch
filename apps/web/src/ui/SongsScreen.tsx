import { useEffect, useMemo, useState } from "react";
import type { Index } from "@poppitch/schema";
import { fetchIndex } from "../audio/loader";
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
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const settings = useSettings();

  useEffect(() => {
    fetchIndex()
      .then(setIndex)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  const songs = useMemo(() => {
    const q = query.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
    return (index?.songs ?? []).filter((s) =>
      s.title.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().includes(q),
    );
  }, [index, query]);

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
        {songs.map((s) => {
          const singable = s.parts.filter((p) => p.singable);
          const last = settings.lastPartBySong[s.id];
          const isOpen = open === s.id;
          return (
            <li key={s.id} className={`song card${settings.lastSongId === s.id ? " recent" : ""}`}>
              <button
                className="song-head"
                aria-expanded={isOpen}
                onClick={() => setOpen(isOpen ? null : s.id)}
              >
                <span className="song-name">{s.title}</span>
                <span className="muted small">
                  {t("songs.meta", {
                    n: singable.length,
                    d: duration(s.durationSeconds),
                    mb: num(s.downloadBytes / 1e6, 0),
                  })}
                </span>
              </button>
              {(isOpen || (settings.lastSongId === s.id && open === null)) && (
                <div className="parts">
                  <p className="small muted">{t("songs.pickPart")}</p>
                  <div className="row wrap">
                    {singable.map((p) => (
                      <button
                        key={p.id}
                        className={`btn${last === p.id ? " accent" : ""}`}
                        onClick={() => navigate({ name: "practice", songId: s.id, partId: p.id })}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
