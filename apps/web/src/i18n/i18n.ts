import fr from "./fr.json";

type Dict = Record<string, string>;
const dicts: Record<string, Dict> = { fr: fr as Dict };
let current: Dict = dicts[import.meta.env.VITE_DEFAULT_LOCALE ?? "fr"] ?? (fr as Dict);

export function setLocale(locale: string): void {
  current = dicts[locale] ?? (fr as Dict);
}

/** Translates a key; `{name}` placeholders are replaced from params. Missing keys show the key. */
export function t(key: string, params?: Record<string, string | number>): string {
  let s = current[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) s = s.split(`{${k}}`).join(String(v));
  }
  return s;
}

export function hasKey(key: string): boolean {
  return key in current;
}

/** French number formatting with a fixed number of decimals. */
export function num(v: number, decimals = 0): string {
  return v.toLocaleString("fr-FR", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/** Rounds to a step (5 cents, 10 ms…) for honest display (04 §6). */
export function approx(v: number, step: number): string {
  return num(Math.round(v / step) * step);
}
