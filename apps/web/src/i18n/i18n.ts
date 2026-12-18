/**
 * Interface language: French (the source, fr.json) or English (en.json), same keys. The language
 * is the one picked in the app (kept on this device), else the browser's: French for fr-*,
 * English otherwise. Changing it reloads the page. `npm run i18n:check` fails when a key or a
 * placeholder is missing in one language, or a server message has no English (server-en.json).
 */
import fr from "./fr.json";
import en from "./en.json";
import serverEn from "./server-en.json";

export type Lang = "fr" | "en";
type Dict = Record<string, string>;
const dicts: Record<Lang, Dict> = { fr: fr as Dict, en: en as Dict };
const KEY = "poppitch.lang";

function initial(): Lang {
  try {
    const s = localStorage.getItem(KEY);
    if (s === "fr" || s === "en") return s;
  } catch {
    /* no storage */
  }
  const nav = typeof navigator !== "undefined" ? navigator.language || "" : "";
  return nav.toLowerCase().startsWith("fr") ? "fr" : "en";
}

export const lang: Lang = initial();
/** BCP 47 tag for dates and numbers */
export const locale = lang === "fr" ? "fr-FR" : "en-GB";
if (typeof document !== "undefined") {
  document.documentElement.lang = lang;
  // the server writes its e-mails in the same language
  document.cookie = `poppitch_lang=${lang}; path=/; max-age=31536000; samesite=lax`;
}
const current: Dict = dicts[lang];

export function setLang(l: Lang): void {
  try {
    localStorage.setItem(KEY, l);
  } catch {
    /* no storage */
  }
  location.reload();
}

/** Translates a key; `{name}` placeholders are replaced from params. Missing keys show the key. */
export function t(key: string, params?: Record<string, string | number>): string {
  let s = current[key] ?? (fr as Dict)[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) s = s.split(`{${k}}`).join(String(v));
  }
  return s;
}

export function hasKey(key: string): boolean {
  return key in current;
}

/** A message from the server (always written in French), in the interface language. */
export function tServer(msg: string): string {
  if (lang === "fr") return msg;
  return (serverEn as Dict)[msg] ?? msg.replace(/^HTTP (\d+)$/, "HTTP $1");
}

/** Number formatting of the interface language with a fixed number of decimals. */
export function num(v: number, decimals = 0): string {
  return v.toLocaleString(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/** Rounds to a step (5 cents, 10 ms…) for honest display (04 §6). */
export function approx(v: number, step: number): string {
  return num(Math.round(v / step) * step);
}
