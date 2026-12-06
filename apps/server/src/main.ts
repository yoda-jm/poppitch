/**
 * PopPitch server (production): the app, the song packages and the take drop box behind the
 * choir's login. No dependencies: Node >= 24 runs this TypeScript directly.
 *
 * Env: PORT (8080), POPPITCH_ROOT (the published folder, /srv/poppitch in the container), with
 *   current/        the app release (symlink, written by publish.ts)
 *   arrangements/   the song packages
 *   uploads/        takes sent by singers
 *   auth/           config.json (password hashes, session key), singers.json (the names)
 * Started as root (the platform's data folder), it hands auth/ and uploads/ to the `node` user
 * and drops to it.
 */
import { createServer } from "node:http";
import { chownSync, mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { PopPitchServer } from "./app.ts";

const PORT = Number(process.env.PORT ?? 8080);
const ROOT = resolve(process.env.POPPITCH_ROOT ?? "/srv/poppitch");
const AUTH = join(ROOT, "auth");
const UPLOADS = join(ROOT, "uploads");

function chownTree(dir: string, uid: number, gid: number): void {
  chownSync(dir, uid, gid);
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) chownTree(p, uid, gid);
    else chownSync(p, uid, gid);
  }
}

for (const d of [AUTH, UPLOADS]) mkdirSync(d, { recursive: true, mode: 0o700 });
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
  arrangementsDir: join(ROOT, "arrangements"),
  uploadsDir: UPLOADS,
  webDir: join(ROOT, "current"),
});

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
server.listen(PORT, () => console.log(`PopPitch on :${PORT} (${ROOT})`));

const stop = () => server.close(() => process.exit(0));
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
