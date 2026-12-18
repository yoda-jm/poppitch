/**
 * PopPitch server (production): the app, the song packages, the take drop box and the publishing
 * API behind the choir's login. No dependencies: Node >= 24 runs this TypeScript directly.
 *
 * Folders (env):
 *   POPPITCH_DATA     data folder (default ./data; POPPITCH_ROOT is the older name), holding
 *     auth/           singers.json (the names), links.json (pending admin links), config.json
 *     uploads/        takes sent by singers (POPPITCH_UPLOADS to put them elsewhere)
 *     arrangements/   the song packages (POPPITCH_SONGS to put them elsewhere)
 *     current/        the app release written by publish.ts/deploy-vibe.ts, if any
 *   POPPITCH_CONFIG   config.json, or a folder for it (default <data>/auth/config.json); may be
 *                     read-only: settings from the environment then apply in memory
 *   POPPITCH_WEB      the built app (default <data>/current, else apps/web/dist)
 * plus PORT (8080) and the settings of configFromEnv (auth.ts): passwords and API token (hashed
 * into config.json; they can be removed from the environment afterwards), public URL, admin
 * e-mails, SMTP relay. With no password anywhere, the first start generates them and prints them
 * once in the log.
 * Started as root (a platform's data folder), it hands auth/ and uploads/ to the `node` user and
 * drops to it.
 */
import { createServer } from "node:http";
import { chownSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { PopPitchServer } from "./app.ts";
import { configFromEnv } from "./auth.ts";

const PORT = Number(process.env.PORT ?? 8080);
const DATA = resolve(process.env.POPPITCH_DATA || process.env.POPPITCH_ROOT || "data");
const AUTH = join(DATA, "auth");
const UPLOADS = resolve(process.env.POPPITCH_UPLOADS || join(DATA, "uploads"));
const SONGS = resolve(process.env.POPPITCH_SONGS || join(DATA, "arrangements"));
const CONFIG = (() => {
  const c = resolve(process.env.POPPITCH_CONFIG || join(AUTH, "config.json"));
  return existsSync(c) && statSync(c).isDirectory() ? join(c, "config.json") : c;
})();
const WEB = resolve(
  process.env.POPPITCH_WEB ||
    (existsSync(join(DATA, "current")) ? join(DATA, "current") : "") ||
    join(import.meta.dirname, "../../web/dist"),
);

function chownTree(dir: string, uid: number, gid: number): void {
  chownSync(dir, uid, gid);
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) chownTree(p, uid, gid);
    else chownSync(p, uid, gid);
  }
}

for (const d of [AUTH, UPLOADS]) mkdirSync(d, { recursive: true, mode: 0o700 });
mkdirSync(SONGS, { recursive: true });
if (process.getuid?.() === 0) {
  // The `node` user of the official image.
  const uid = Number(process.env.POPPITCH_UID ?? 1000);
  const gid = Number(process.env.POPPITCH_GID ?? 1000);
  for (const d of [AUTH, UPLOADS]) chownTree(d, uid, gid);
  process.setgid!(gid);
  process.setuid!(uid);
}

const app = new PopPitchServer({
  authDir: AUTH,
  configFile: CONFIG,
  arrangementsDir: SONGS,
  uploadsDir: UPLOADS,
  webDir: WEB,
});

const fromEnv = configFromEnv(process.env);
if (Object.keys(fromEnv).length && !app.auth.update(fromEnv))
  console.log(`${CONFIG} is read-only: the settings from the environment are kept in memory only.`);
const generated = app.auth.firstStart();
if (generated)
  console.log(
    [
      "",
      generated.kept
        ? "PopPitch: secrets generated (first start; shown only this once, only their hashes are kept)"
        : `PopPitch: secrets generated, but ${CONFIG} is read-only: they are valid until the next restart only. Set them in the environment instead.`,
      generated.group && `  group password (singers):      ${generated.group}`,
      generated.admin && `  admin password:                ${generated.admin}`,
      generated.api && `  API token (npm run upload):    ${generated.api}`,
      "Change them later with POPPITCH_GROUP_PASSWORD / POPPITCH_ADMIN_PASSWORD / POPPITCH_API_TOKEN.",
      "",
    ]
      .filter((l) => l !== undefined)
      .join("\n"),
  );

const SECURITY: Record<string, string> = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; " +
    "style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; " +
    "connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
  "Permissions-Policy": "microphone=(self), camera=(), geolocation=()",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

const server = createServer((req, res) => {
  for (const [k, v] of Object.entries(SECURITY)) res.setHeader(k, v);
  void app.handle(req, res);
});
server.requestTimeout = 0; // long uploads on slow phones
server.headersTimeout = 60_000;
server.listen(PORT, () =>
  console.log(`PopPitch on :${PORT} (data ${DATA}, songs ${SONGS}, config ${CONFIG}, app ${WEB})`),
);

const stop = () => server.close(() => process.exit(0));
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
