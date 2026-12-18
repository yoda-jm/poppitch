/**
 * npm run i18n:check — fails when the interface is not fully translated:
 *   - fr.json and en.json must have the same keys, no empty text, and the same {placeholders};
 *   - every message the server sends (fail(…, "…"), failed(ip, "…"), error: "…") must have its
 *     English in server-en.json.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const I18N = join(ROOT, "apps/web/src/i18n");
const load = (f: string) =>
  JSON.parse(readFileSync(join(I18N, f), "utf8")) as Record<string, string>;
const fr = load("fr.json");
const en = load("en.json");
const serverEn = load("server-en.json");
const problems: string[] = [];
const holes = (s: string) =>
  [...s.matchAll(/\{(\w+)\}/g)]
    .map((m) => m[1])
    .sort()
    .join(",");

for (const k of Object.keys(fr)) {
  if (!(k in en)) problems.push(`en.json: missing "${k}" (fr: ${JSON.stringify(fr[k])})`);
  else if (!en[k]!.trim()) problems.push(`en.json: empty "${k}"`);
  else if (holes(fr[k]!) !== holes(en[k]!))
    problems.push(`placeholders differ for "${k}": fr {${holes(fr[k]!)}} / en {${holes(en[k]!)}}`);
  if (!fr[k]!.trim()) problems.push(`fr.json: empty "${k}"`);
}
for (const k of Object.keys(en)) if (!(k in fr)) problems.push(`fr.json: missing "${k}"`);

// Keys used in the code that exist in neither file.
const used = new Set<string>();
const walk = (dir: string) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.tsx?$/.test(e.name))
      for (const m of readFileSync(p, "utf8").matchAll(/\bt\(\s*"([\w.]+)"/g)) used.add(m[1]!);
  }
};
walk(join(ROOT, "apps/web/src"));
for (const k of used)
  if (!(k in fr)) problems.push(`key used in the code but not in fr.json: "${k}"`);

const serverDir = join(ROOT, "apps/server/src");
for (const f of readdirSync(serverDir).filter((f) => f.endsWith(".ts"))) {
  const src = readFileSync(join(serverDir, f), "utf8");
  for (const re of [
    /\bfail\(\s*[^,()]+(?:\([^)]*\))?[^,]*,\s*"([^"]+)"/g,
    /\bfailed\(\s*ip,\s*"([^"]+)"/g,
    /\berror:\s*"([^"]+)"/g,
  ])
    for (const m of src.matchAll(re))
      if (!(m[1]! in serverEn))
        problems.push(`server-en.json: no English for ${JSON.stringify(m[1])} (${f})`);
}

if (problems.length) {
  console.error(problems.join("\n"));
  console.error(`\n${problems.length} translation problem(s).`);
  process.exit(1);
}
console.log(
  `i18n: ${Object.keys(fr).length} texts in French and English, ${Object.keys(serverEn).length} server messages.`,
);
