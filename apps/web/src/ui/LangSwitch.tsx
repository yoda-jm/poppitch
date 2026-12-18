import { useEffect, useId, useRef, useState } from "react";
import { lang, setLang, t, type Lang } from "../i18n/i18n";

/** The languages, each named in its own language. */
const LANGS: { id: Lang; name: string; short: string }[] = [
  { id: "fr", name: "Français", short: "FR" },
  { id: "en", name: "English", short: "EN" },
];

/** A small flag drawn in SVG (emoji flags do not show on Windows). */
export function Flag({ id }: { id: Lang }) {
  const clip = useId();
  return (
    <svg className="flag" viewBox="0 0 60 40" preserveAspectRatio="xMidYMid slice" aria-hidden>
      {id === "fr" ? (
        <>
          <rect width="20" height="40" fill="#0055a4" />
          <rect x="20" width="20" height="40" fill="#fff" />
          <rect x="40" width="20" height="40" fill="#ef4135" />
        </>
      ) : (
        <g transform="translate(0 5)">
          <clipPath id={clip}>
            <path d="M30,15 h30 v15 z v15 h-30 z h-30 v-15 z v-15 h30 z" />
          </clipPath>
          <rect y="-5" width="60" height="40" fill="#012169" />
          <path d="M0,0 L60,30 M60,0 L0,30" stroke="#fff" strokeWidth="6" />
          <path
            d="M0,0 L60,30 M60,0 L0,30"
            clipPath={`url(#${clip})`}
            stroke="#c8102e"
            strokeWidth="4"
          />
          <path d="M30,-5 v40 M0,15 h60" stroke="#fff" strokeWidth="10" />
          <path d="M30,-5 v40 M0,15 h60" stroke="#c8102e" strokeWidth="6" />
        </g>
      )}
    </svg>
  );
}

/** Language drop-down: the current language with its flag; the choice is kept on this device. */
export function LangSwitch({ className = "" }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const menuId = useId();
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const cur = LANGS.find((l) => l.id === lang) ?? LANGS[0]!;
  return (
    <div className={`lang ${className}`} ref={box}>
      <button
        type="button"
        className="who lang-switch"
        title={t("lang.label")}
        aria-label={`${t("lang.label")} : ${cur.name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen(!open)}
      >
        <Flag id={cur.id} />
        <span className="lang-short">{cur.short}</span>
        {"▾"}
      </button>
      {open && (
        <div className="lang-menu" role="menu" id={menuId}>
          {LANGS.map((l) => (
            <button
              key={l.id}
              type="button"
              role="menuitemradio"
              aria-checked={l.id === lang}
              className="lang-item"
              onClick={() => {
                setOpen(false);
                if (l.id !== lang) setLang(l.id);
              }}
            >
              <span className="lang-check">{l.id === lang ? "✓" : ""}</span>
              <Flag id={l.id} />
              <span>{l.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
