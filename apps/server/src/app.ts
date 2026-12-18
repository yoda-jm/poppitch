/**
 * PopPitch requests: the login API (/api), the song packages (/arrangements, signed-in singers
 * only), the write-only take drop box (/uploads), the publishing API (/api/packages, API token
 * only) and, in production, the built app (public: it holds no songs). The Vite dev server mounts
 * the same handler without the app part.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { createReadStream, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, normalize, relative, sep } from "node:path";
import { Auth, type Session } from "./auth.ts";
import { Singers, type Singer } from "./singers.ts";
import { cleanSetting, SongSettings } from "./songs.ts";
import { fail, HttpError, json, readJson, receiveFile, sendFile } from "./http.ts";

export interface Options {
  /** Login data: the list of names (singers.json), pending admin links, config.json by default. */
  authDir: string;
  /** config.json (hashed secrets, e-mail settings); default <authDir>/config.json. */
  configFile?: string;
  /** Song packages (index.json, <song>/…, soundfont/…). */
  arrangementsDir: string;
  /** Where sent takes are written. */
  uploadsDir: string;
  /** The built app (index.html, assets/); null when another server serves it (Vite dev). */
  webDir: string | null;
}

interface Ctx {
  session: Session | null;
  singer: Singer | null;
  admin: boolean;
}

type Need = "none" | "session" | "singer" | "admin";
type Handler = (
  req: IncomingMessage,
  res: ServerResponse,
  ctx: Ctx,
  params: string[],
) => void | Promise<void>;

/** Take file name sent by the app (same rule as before the login, I09). */
const UPLOAD_NAME = /^\/uploads\/([A-Za-z0-9_-]{8,100}\.zip)$/;
const UPLOAD_MAX = 100 * 1024 * 1024;
/** A file of a song package as the publishing tool sends it: <song>/<file> or index.json. */
const PACKAGE_PATH =
  /^\/api\/packages\/((?:[A-Za-z0-9][A-Za-z0-9._-]*\/)*[A-Za-z0-9][A-Za-z0-9._-]*)$/;
const PACKAGE_MAX = 500 * 1024 * 1024;

/** A name as a file-name part: "Hélène M." → "helene-m". */
export function slug(name: string): string {
  return (
    name
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 30) || "x"
  );
}

/** A path under `base` for the URL part `rel`, or null if it escapes it or names a dotfile. */
function under(base: string, rel: string): string | null {
  let p: string;
  try {
    p = normalize(decodeURIComponent(rel));
  } catch {
    return null;
  }
  if (p.includes("\0") || p.split(/[\\/]/).some((x) => x.startsWith("."))) return null;
  const file = join(base, p);
  return file === base || file.startsWith(base + sep) ? file : null;
}

export class PopPitchServer {
  readonly auth: Auth;
  readonly singers: Singers;
  readonly songs: SongSettings;
  private readonly o: Options;
  private routes: { method: string; re: RegExp; need: Need; h: Handler }[] = [];

  constructor(o: Options) {
    this.o = o;
    this.auth = new Auth(o.authDir, o.configFile);
    this.singers = new Singers(o.authDir);
    this.songs = new SongSettings(o.authDir);
    const r = (method: string, path: string, need: Need, h: Handler) =>
      this.routes.push({
        method,
        re: new RegExp(`^${path.replace(/:\w+/g, "([A-Za-z0-9_-]+)")}$`),
        need,
        h,
      });

    // ---- session ----
    r("POST", "/api/login", "none", async (req, res) => {
      const b = await readJson<{ password?: string }>(req);
      const { admin } = this.auth.login(req, res, String(b.password ?? ""));
      json(res, 200, { ok: true, admin });
    });
    r("POST", "/api/logout", "none", (_req, res) => {
      this.auth.clear(res);
      json(res, 200, { ok: true });
    });
    r("GET", "/api/me", "none", (_req, res, ctx) => {
      if (!ctx.session) return json(res, 401, { error: "Non connecté" });
      json(res, 200, { singer: ctx.singer, admin: ctx.admin });
    });
    r("POST", "/api/admin", "session", async (req, res, ctx) => {
      const b = await readJson<{ password?: string }>(req);
      this.auth.checkAdmin(req, String(b.password ?? ""));
      this.auth.setSession(req, res, { ...ctx.session!, admin: true });
      json(res, 200, { ok: true });
    });
    // admin by a link sent by e-mail (instead of the admin password)
    r("GET", "/api/auth", "none", (_req, res) =>
      json(res, 200, { magicLink: this.auth.magicLinks() }),
    );
    r("POST", "/api/admin/link", "none", async (req, res) => {
      const b = await readJson<{ email?: string; singerId?: string }>(req);
      const out = await this.auth.sendLink(
        req,
        {
          email: b.email ? String(b.email) : undefined,
          singerId: b.singerId ? String(b.singerId) : undefined,
        },
        (id) => this.singers.get(id)?.name ?? null,
        (name) =>
          this.singers.all().find((x) => x.name.toLowerCase() === name.toLowerCase())?.id ?? null,
      );
      json(res, 200, { ok: true, ...out });
    });
    r("POST", "/api/admin/link/redeem", "none", async (req, res, ctx) => {
      const b = await readJson<{ token?: string }>(req);
      this.auth.redeemLink(req, res, ctx.session, String(b.token ?? ""));
      json(res, 200, { ok: true });
    });
    r("POST", "/api/me/singer", "session", async (req, res, ctx) => {
      const b = await readJson<{ id?: string; name?: string; password?: string }>(req);
      let singer: Singer;
      let admin = ctx.admin;
      if (!b.id) {
        if (!ctx.admin) fail(403, "Choisis ton nom dans la liste (l'admin ajoute les nouveaux)");
        singer = this.singers.add(String(b.name ?? ""));
      } else {
        singer = this.singers.get(String(b.id)) ?? fail(404, "Nom inconnu");
        // An admin's name may give the admin password (once per device) to manage the names;
        // without it, the session is an ordinary singer's.
        if (singer.admin && !admin && b.password) {
          this.auth.checkAdmin(req, String(b.password));
          admin = true;
        }
      }
      this.auth.setSession(req, res, { ...ctx.session!, singerId: singer.id, admin });
      json(res, 200, { singer });
    });
    r("DELETE", "/api/me/singer", "session", (req, res, ctx) => {
      this.auth.setSession(req, res, { ...ctx.session!, singerId: null });
      json(res, 200, { ok: true });
    });

    // ---- names ----
    r("GET", "/api/singers", "session", (_req, res) => {
      json(res, 200, { singers: this.singers.all() });
    });
    r("POST", "/api/singers", "admin", async (req, res) => {
      const b = await readJson<{ name?: string; color?: string; admin?: boolean }>(req);
      const s = this.singers.add(String(b.name ?? ""), b.color, !!b.admin);
      json(res, 201, { singer: s });
    });
    r("PATCH", "/api/singers/:id", "admin", async (req, res, _ctx, [id]) => {
      const b = await readJson<{ name?: string; color?: string; admin?: boolean }>(req);
      json(res, 200, { singer: this.singers.update(id!, b) });
    });
    r("DELETE", "/api/singers/:id", "admin", (_req, res, _ctx, [id]) => {
      this.singers.remove(id!);
      json(res, 200, { ok: true });
    });

    // ---- song settings (groups, part labels, sung or not) ----
    r("GET", "/api/songs/settings", "singer", (_req, res) => {
      json(res, 200, { settings: this.songs.all() });
    });
    r("PUT", "/api/songs/:id/settings", "admin", async (req, res, _ctx, [id]) => {
      const s = cleanSetting(await readJson<unknown>(req));
      this.songs.set(id!, s);
      json(res, 200, { settings: s ?? {} });
    });
  }

  private ctx(req: IncomingMessage): Ctx {
    const session = this.auth.session(req);
    const singer = session?.singerId ? this.singers.get(session.singerId) : null;
    return { session, singer, admin: !!session?.admin };
  }

  private check(ctx: Ctx, need: Need): void {
    if (need === "none") return;
    if (!ctx.session) fail(401, "Non connecté");
    if (need === "singer" && !ctx.singer && !ctx.admin) fail(409, "Choisis ton nom");
    if (need === "admin" && !ctx.admin) fail(403, "Réservé à l'admin");
  }

  /** Handles the request if it is PopPitch's; false to let the caller serve it (Vite). */
  async handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const url = new URL(req.url ?? "/", "http://x");
    const path = url.pathname;
    try {
      if (path === "/healthz") {
        json(res, 200, { ok: true });
        return true;
      }
      if (path === "/api/packages" || path.startsWith("/api/packages/")) {
        await this.packages(req, res, path);
        return true;
      }
      if (path.startsWith("/api/")) {
        for (const route of this.routes) {
          if (route.method !== req.method) continue;
          const m = route.re.exec(path);
          if (!m) continue;
          const ctx = this.ctx(req);
          this.check(ctx, route.need);
          await route.h(req, res, ctx, m.slice(1));
          return true;
        }
        fail(404, "Route inconnue");
      }
      if (path.startsWith("/arrangements/")) {
        if (req.method !== "GET" && req.method !== "HEAD") fail(405, "Méthode non permise");
        this.check(this.ctx(req), "singer");
        const rel = path.slice("/arrangements/".length);
        const file = under(this.o.arrangementsDir, rel);
        if (!file || /(^|\/)import-report\.json$/.test(rel)) fail(404, "Introuvable");
        // The catalogue changes on each import; the packages are versioned (?v=contentHash).
        sendFile(req, res, file!, rel === "index.json" ? "no-cache" : "private, max-age=86400");
        return true;
      }
      if (path.startsWith("/uploads/")) {
        // Write-only: nothing can be read or listed over HTTP (the organiser fetches over SSH).
        const m = UPLOAD_NAME.exec(path);
        if (req.method !== "PUT" || !m) fail(req.method === "PUT" ? 400 : 405, "Interdit");
        const ctx = this.ctx(req);
        this.check(ctx, "singer");
        mkdirSync(this.o.uploadsDir, { recursive: true, mode: 0o700 });
        const who = ctx.singer ? slug(ctx.singer.name) : "admin";
        await receiveFile(req, join(this.o.uploadsDir, `${who}--${m![1]}`), UPLOAD_MAX);
        json(res, 201, { ok: true });
        return true;
      }
      if (!this.o.webDir) return false;
      return this.serveApp(req, res, path, this.o.webDir);
    } catch (e) {
      if (res.headersSent) res.destroy();
      else if (e instanceof HttpError) json(res, e.status, { error: e.message });
      else {
        console.error(e);
        json(res, 500, { error: "Erreur serveur" });
      }
      return true;
    }
  }

  private hashes = new Map<string, { mtime: number; size: number; sha256: string }>();

  /** sha256 of a package file, cached by modification time and size. */
  private async hashOf(rel: string, file: string): Promise<{ size: number; sha256: string }> {
    const st = statSync(file);
    const c = this.hashes.get(rel);
    if (c && c.mtime === st.mtimeMs && c.size === st.size) return c;
    const h = createHash("sha256");
    for await (const chunk of createReadStream(file)) h.update(chunk as Buffer);
    const v = { mtime: st.mtimeMs, size: st.size, sha256: h.digest("hex") };
    this.hashes.set(rel, v);
    return v;
  }

  /**
   * The publishing API (npm run upload), API token only:
   *   GET    /api/packages              every file with its size and sha256 (to send only changes),
   *                                      and the admins' song settings (for the importer)
   *   PUT    /api/packages/<song>/<file> writes a file (index.json last, once the songs are there)
   *   DELETE /api/packages/<path>        removes a song's folder or a stale file
   */
  private async packages(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    if (!this.auth.apiToken(req)) fail(401, "Jeton d'API requis");
    const base = this.o.arrangementsDir;
    if (path === "/api/packages") {
      if (req.method !== "GET") fail(405, "Méthode non permise");
      const files: Record<string, { size: number; sha256: string }> = {};
      const walk = async (dir: string) => {
        if (!existsSync(dir)) return;
        for (const e of readdirSync(dir, { withFileTypes: true })) {
          if (e.name.startsWith(".") || e.name.endsWith(".part")) continue;
          const p = join(dir, e.name);
          if (e.isDirectory()) await walk(p);
          else if (e.isFile()) {
            const rel = relative(base, p).split(sep).join("/");
            const { size, sha256 } = await this.hashOf(rel, p);
            files[rel] = { size, sha256 };
          }
        }
      };
      await walk(base);
      // The importer applies the parts an admin made singable.
      return json(res, 200, { files, settings: this.songs.all() });
    }
    const m = PACKAGE_PATH.exec(path);
    const file = m ? under(base, m[1]!) : null;
    if (!m || !file) fail(400, "Chemin invalide");
    if (req.method === "PUT") {
      mkdirSync(dirname(file!), { recursive: true });
      await receiveFile(req, file!, PACKAGE_MAX);
      return json(res, 201, { ok: true });
    }
    if (req.method === "DELETE") {
      if (m![1] === "index.json") fail(400, "index.json se remplace, il ne se supprime pas");
      rmSync(file!, { recursive: true, force: true });
      for (const k of this.hashes.keys())
        if (k === m![1] || k.startsWith(`${m![1]}/`)) this.hashes.delete(k);
      return json(res, 200, { ok: true });
    }
    fail(405, "Méthode non permise");
  }

  /** The built app: hashed assets cached for long, any other path falls back to index.html. */
  private serveApp(req: IncomingMessage, res: ServerResponse, path: string, web: string): boolean {
    if (req.method !== "GET" && req.method !== "HEAD") fail(405, "Méthode non permise");
    const file = path === "/" ? null : under(web, path);
    if (file && existsSync(file) && statSync(file).isFile()) {
      const hashed = path.startsWith("/assets/");
      sendFile(req, res, file, hashed ? "public, max-age=31536000, immutable" : "no-cache");
    } else sendFile(req, res, join(web, "index.html"), "no-cache");
    return true;
  }
}
