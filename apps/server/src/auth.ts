/**
 * Access (specs/increments/I09-deployment.md, same model as PopRecord):
 *   - one shared group password opens a session; the singer then picks their name in the list;
 *   - the admin password opens or raises a session to admin (manages the list of names);
 *   - a name flagged admin asks for the admin password when picked (optional: without it, the
 *     session is an ordinary singer's).
 *   - or, without the admin password, a single-use link sent by e-mail to an admin address
 *     (`admins` in config.json, sent through `mail`) raises the session that opens it the same
 *     way; pending links are kept in <auth>/links.json (hashed).
 * Secrets live in <auth>/config.json (scrypt hashes and the session signing key), written by
 * the deploy script. Sessions are signed cookies: nothing to store on the server.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { clientIp, cookies, fail } from "./http.ts";
import { sendMail, type MailConfig } from "./mail.ts";

export interface Secrets {
  groupPassword?: string;
  adminPassword?: string;
  sessionKey?: string;
  /** who may get an admin link by e-mail; `singer` = their name in the app (one click from it) */
  admins?: { email: string; singer?: string }[];
  mail?: MailConfig;
  /** https://host of the app, for the links in e-mails (never taken from the request) */
  publicUrl?: string;
}

interface LinkRec {
  /** sha256 of the token */
  h: string;
  email: string;
  singerId: string | null;
  at: number;
  exp: number;
  used?: number;
}

const LINK_MINUTES = 15;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const maskEmail = (e: string) =>
  e.replace(
    /^(.)([^@]*)(@.*)$/,
    (_m, a: string, b: string, d: string) => `${a}${"•".repeat(Math.min(6, b.length))}${d}`,
  );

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
  private readonly linksFile: string;
  private linkAsks = new Map<string, { n: number; until: number }>();
  private cache: { mtime: number; secrets: Secrets } = { mtime: -1, secrets: {} };
  private failures = new Map<string, { n: number; until: number }>();

  constructor(dir: string) {
    mkdirSync(dir, { recursive: true });
    this.file = join(dir, "config.json");
    this.linksFile = join(dir, "links.json");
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

  private failed(ip: string, msg = "Mot de passe incorrect"): never {
    const f = this.failures.get(ip);
    const n = f && f.until > Date.now() ? f.n + 1 : 1;
    this.failures.set(ip, { n, until: Date.now() + 60_000 });
    if (this.failures.size > 10_000) this.failures.clear();
    return fail(401, msg);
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

  /** Whether admin links by e-mail are set up (the login screens offer them then). */
  magicLinks(): boolean {
    const s = this.secrets();
    return !!(s.mail?.host && s.mail.from && s.admins?.length);
  }

  private links(): LinkRec[] {
    try {
      const all = JSON.parse(readFileSync(this.linksFile, "utf8")) as LinkRec[];
      return all.filter((l) => l.exp > Date.now() - 86400_000);
    } catch {
      return [];
    }
  }
  private saveLinks(l: LinkRec[]): void {
    writeFileSync(this.linksFile + ".tmp", JSON.stringify(l) + "\n", { mode: 0o600 });
    renameSync(this.linksFile + ".tmp", this.linksFile);
  }

  /**
   * Sends a single-use admin link (valid LINK_MINUTES) to an admin address: the one of the admin
   * name `singerId`, or `email` if it is in the list. An unknown address gets the same answer as
   * a known one (nothing tells which addresses are admins).
   */
  async sendLink(
    req: IncomingMessage,
    b: { email?: string; singerId?: string },
    singerName: (id: string) => string | null,
    singerIdOf: (name: string) => string | null,
  ): Promise<{ sentTo: string | null }> {
    const ip = clientIp(req);
    const t = Date.now();
    const a = this.linkAsks.get(ip);
    const live = a && a.until > t;
    if (live && a.n >= 6) fail(429, "Trop de demandes, réessaie dans quelques minutes");
    this.linkAsks.set(ip, { n: live ? a.n + 1 : 1, until: live ? a.until : t + 10 * 60_000 });
    const s = this.secrets();
    if (!this.magicLinks()) fail(503, "L'envoi de lien par e-mail n'est pas configuré");
    let entry: { email: string; singer?: string } | undefined;
    if (b.singerId) {
      const name = singerName(b.singerId);
      entry = s.admins!.find((x) => !!name && x.singer?.toLowerCase() === name.toLowerCase());
      if (!entry) fail(400, "Pas d'adresse e-mail admin pour ce nom");
    } else {
      const email = String(b.email ?? "")
        .trim()
        .toLowerCase();
      if (!/^[^@\s]+@[^@\s]+$/.test(email)) fail(400, "Adresse e-mail invalide");
      entry = s.admins!.find((x) => x.email.toLowerCase() === email);
      if (!entry) return { sentTo: null };
    }
    const email = entry!.email;
    const links = this.links();
    if (links.some((l) => l.email === email && !l.used && l.at > t - 60_000))
      fail(
        429,
        "Un lien vient de partir à cette adresse : regarde tes e-mails (ou réessaie dans une minute)",
      );
    const token = randomBytes(32).toString("base64url");
    const rec: LinkRec = {
      h: sha256(token),
      email,
      singerId: entry!.singer ? singerIdOf(entry!.singer) : null,
      at: t,
      exp: t + LINK_MINUTES * 60_000,
    };
    this.saveLinks([...links, rec]);
    const base = (s.publicUrl ?? `http://${req.headers.host ?? "localhost"}`).replace(/\/$/, "");
    const link = `${base}/#/admin-link/${token}`;
    const app = s.mail!.fromName || "PopPitch";
    try {
      await sendMail(s.mail!, {
        to: email,
        subject: `${app} : ton lien admin`,
        text:
          `Pour ouvrir l'accès admin de ${app}, ouvre ce lien dans le navigateur où tu veux être admin :\n\n${link}\n\n` +
          `Il ne marche qu'une fois et pendant ${LINK_MINUTES} minutes. Tu restes ensuite admin sur cet appareil, comme avec le mot de passe.\n` +
          `Si tu n'as rien demandé, ignore ce message.\n`,
        html:
          `<p>Pour ouvrir l'accès admin de ${app}, ouvre ce lien dans le navigateur où tu veux être admin :</p>` +
          `<p><a href="${link}" style="display:inline-block;padding:10px 16px;background:#e0457b;color:#fff;border-radius:8px;text-decoration:none">Devenir admin sur cet appareil</a></p>` +
          `<p style="color:#666;font-size:13px">Il ne marche qu'une fois et pendant ${LINK_MINUTES} minutes. Tu restes ensuite admin sur cet appareil, comme avec le mot de passe.<br>Si tu n'as rien demandé, ignore ce message.</p>`,
      });
    } catch (e) {
      this.saveLinks(this.links().filter((l) => l.h !== rec.h));
      console.error("admin link mail:", (e as Error).message);
      fail(502, "L'e-mail n'a pas pu partir. Réessaie plus tard ou utilise le mot de passe admin.");
    }
    return { sentTo: b.singerId ? maskEmail(email) : null };
  }

  /** The link's token -> this browser's session becomes admin (a new session if it has none). */
  redeemLink(
    req: IncomingMessage,
    res: ServerResponse,
    session: Session | null,
    token: string,
  ): void {
    const ip = this.throttle(req);
    const h = sha256(String(token));
    const links = this.links();
    const rec = links.find((l) => l.h === h && !l.used && l.exp > Date.now());
    if (!rec) this.failed(ip, "Lien expiré ou déjà utilisé : demandes-en un autre");
    rec!.used = Date.now();
    this.saveLinks(links);
    if (session)
      this.setSession(req, res, {
        ...session,
        admin: true,
        singerId: session.singerId ?? rec!.singerId,
      });
    else this.setSession(req, res, { singerId: rec!.singerId, admin: true });
  }

  /** Checks the admin password (throttled like the login). */
  checkAdmin(req: IncomingMessage, password: string): void {
    const ip = this.throttle(req);
    if (!checkPassword(password, this.secrets().adminPassword)) this.failed(ip);
  }
}
