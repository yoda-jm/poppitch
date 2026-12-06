/**
 * Access (specs/increments/I09-deployment.md, same model as PopRecord):
 *   - one shared group password opens a session; the singer then picks their name in the list;
 *   - the admin password opens or raises a session to admin (manages the list of names);
 *   - a name flagged admin asks for the admin password when picked (optional: without it, the
 *     session is an ordinary singer's).
 * Secrets live in <auth>/config.json (scrypt hashes and the session signing key), written by
 * the deploy script. Sessions are signed cookies: nothing to store on the server.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { clientIp, cookies, fail } from "./http.ts";

export interface Secrets {
  groupPassword?: string;
  adminPassword?: string;
  sessionKey?: string;
}

/** A signed-in device: `singerId` once a name is picked. */
export interface Session {
  singerId: string | null;
  admin: boolean;
  /** Expiry, ms since the epoch. */
  exp: number;
}

export const COOKIE = "pps";
const SESSION_DAYS = 120;
const MAX_FAILURES = 8;

export function hashPassword(pw: string): string {
  const salt = randomBytes(16);
  const h = scryptSync(pw, salt, 32);
  return `scrypt$${salt.toString("base64url")}$${h.toString("base64url")}`;
}

export function checkPassword(pw: string, stored: string | undefined): boolean {
  if (!stored || !pw) return false;
  const [kind, salt, hash] = stored.split("$");
  if (kind !== "scrypt" || !salt || !hash) return false;
  const want = Buffer.from(hash, "base64url");
  const got = scryptSync(pw, Buffer.from(salt, "base64url"), want.length);
  return timingSafeEqual(want, got);
}

export class Auth {
  private readonly file: string;
  private cache: { mtime: number; secrets: Secrets } = { mtime: -1, secrets: {} };
  private failures = new Map<string, { n: number; until: number }>();

  constructor(dir: string) {
    mkdirSync(dir, { recursive: true });
    this.file = join(dir, "config.json");
    if (!this.secrets().sessionKey)
      this.write({ sessionKey: randomBytes(32).toString("base64url") });
  }

  secrets(): Secrets {
    try {
      const m = statSync(this.file).mtimeMs;
      if (m !== this.cache.mtime)
        this.cache = { mtime: m, secrets: JSON.parse(readFileSync(this.file, "utf8")) as Secrets };
    } catch {
      this.cache = { mtime: -1, secrets: {} };
    }
    return this.cache.secrets;
  }

  /** Dev and tests: sets secrets from plain values, hashed. */
  setPasswords(plain: { group?: string; admin?: string }): void {
    const patch: Secrets = {};
    if (plain.group) patch.groupPassword = hashPassword(plain.group);
    if (plain.admin) patch.adminPassword = hashPassword(plain.admin);
    this.write(patch);
  }

  private write(patch: Secrets): void {
    const s = { ...this.secrets(), ...patch };
    writeFileSync(this.file + ".tmp", JSON.stringify(s, null, 2) + "\n", { mode: 0o600 });
    renameSync(this.file + ".tmp", this.file);
    this.cache.mtime = -1;
  }

  private sign(payload: string): string {
    const key = this.secrets().sessionKey ?? fail(503, "Clé de session non configurée");
    return createHmac("sha256", key).update(payload).digest("base64url");
  }

  /** The session of this request, or null (no cookie, bad signature, expired). */
  session(req: IncomingMessage): Session | null {
    const raw = cookies(req)[COOKIE];
    if (!raw) return null;
    const dot = raw.lastIndexOf(".");
    if (dot <= 0) return null;
    const payload = raw.slice(0, dot);
    const want = Buffer.from(this.sign(payload));
    const got = Buffer.from(raw.slice(dot + 1));
    if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
    try {
      const j = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
        s?: unknown;
        a?: unknown;
        e?: unknown;
      };
      const exp = Number(j.e);
      if (!(exp > Date.now())) return null;
      return { singerId: typeof j.s === "string" ? j.s : null, admin: j.a === 1, exp };
    } catch {
      return null;
    }
  }

  /** The signed cookie value for a session (also used by the end-to-end tests). */
  cookieValue(s: Session): string {
    const payload = Buffer.from(
      JSON.stringify({ s: s.singerId, a: s.admin ? 1 : 0, e: s.exp }),
    ).toString("base64url");
    return `${payload}.${this.sign(payload)}`;
  }

  /** Writes the session cookie (keeping the expiry of `s`, or starting a fresh one). */
  setSession(
    req: IncomingMessage,
    res: ServerResponse,
    s: Omit<Session, "exp"> & { exp?: number },
  ): void {
    const exp = s.exp ?? Date.now() + SESSION_DAYS * 86400_000;
    const secure =
      req.headers["x-forwarded-proto"] === "https" ||
      !!(req.socket as { encrypted?: boolean }).encrypted;
    const maxAge = Math.max(0, Math.round((exp - Date.now()) / 1000));
    res.setHeader(
      "Set-Cookie",
      `${COOKIE}=${this.cookieValue({ ...s, exp })}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`,
    );
  }

  clear(res: ServerResponse): void {
    res.setHeader("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  }

  private throttle(req: IncomingMessage): string {
    const ip = clientIp(req);
    const f = this.failures.get(ip);
    if (f && f.until > Date.now() && f.n >= MAX_FAILURES)
      fail(429, "Trop d'essais, réessaie dans une minute");
    return ip;
  }

  private failed(ip: string): never {
    const f = this.failures.get(ip);
    const n = f && f.until > Date.now() ? f.n + 1 : 1;
    this.failures.set(ip, { n, until: Date.now() + 60_000 });
    if (this.failures.size > 10_000) this.failures.clear();
    return fail(401, "Mot de passe incorrect");
  }

  /** Group password → session without a name; the admin password opens it as admin. */
  login(req: IncomingMessage, res: ServerResponse, password: string): { admin: boolean } {
    const ip = this.throttle(req);
    const s = this.secrets();
    if (!s.groupPassword) fail(503, "Mot de passe du groupe non configuré");
    const admin = checkPassword(password, s.adminPassword);
    if (!admin && !checkPassword(password, s.groupPassword)) this.failed(ip);
    this.setSession(req, res, { singerId: null, admin });
    return { admin };
  }

  /** Checks the admin password (throttled like the login). */
  checkAdmin(req: IncomingMessage, password: string): void {
    const ip = this.throttle(req);
    if (!checkPassword(password, this.secrets().adminPassword)) this.failed(ip);
  }
}
