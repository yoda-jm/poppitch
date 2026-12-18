/**
 * Access (specs/increments/I09-deployment.md, same model as PopRecord):
 *   - one shared group password opens a session; the singer then picks their name in the list;
 *   - the admin password opens or raises a session to admin (manages the list of names);
 *   - a name flagged admin asks for the admin password when picked (optional: without it, the
 *     session is an ordinary singer's).
 *   - or, without the admin password, a single-use link sent by e-mail to an admin address
 *     (`admins` in config.json, sent through `mail`) raises the session that opens it the same
 *     way; pending links are kept in <auth>/links.json (hashed).
 *   - the publishing tool (`npm run upload`) uses a bearer API token: it may only write song
 *     packages (no session, no access to the names or the takes).
 * Secrets live in config.json (scrypt/sha256 hashes and the session signing key; <auth>/config.json
 * unless the server is told otherwise): written at start-up from the environment (configFromEnv),
 * generated on a first start without any, or written by a deploy script. A read-only config.json
 * is fine: settings from the environment are then kept in memory. Sessions are signed cookies:
 * nothing to store on the server.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { clientIp, cookies, fail } from "./http.ts";
import { sendMail, type MailConfig } from "./mail.ts";

export interface Secrets {
  groupPassword?: string;
  adminPassword?: string;
  sessionKey?: string;
  /** sha256 of the API token used by the publishing tool */
  apiToken?: string;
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

/**
 * The settings and plain secrets found in the environment, as config.json fields (secrets
 * hashed). Used by the server at start-up.
 *   POPPITCH_GROUP_PASSWORD, POPPITCH_ADMIN_PASSWORD, POPPITCH_API_TOKEN, POPPITCH_SESSION_KEY
 *   POPPITCH_PUBLIC_URL (public https URL, for the links in e-mails)
 *   POPPITCH_ADMIN_EMAILS ("Name=address,address": admins who may get a link by e-mail)
 *   POPPITCH_MAIL_HOST, _PORT (25), _FROM, _FROM_NAME, _USER, _PASS
 * Any of them may instead be read from a file: POPPITCH_GROUP_PASSWORD_FILE=/run/secrets/… (the
 * file's content, trimmed), as with Docker secrets.
 */
export function configFromEnv(env0: Record<string, string | undefined>): Secrets {
  const env: Record<string, string | undefined> = { ...env0 };
  for (const [k, v] of Object.entries(env0))
    if (k.startsWith("POPPITCH_") && k.endsWith("_FILE") && v && !env0[k.slice(0, -5)])
      env[k.slice(0, -5)] = readFileSync(v, "utf8").trim();
  const out: Secrets = {};
  if (env.POPPITCH_GROUP_PASSWORD) out.groupPassword = hashPassword(env.POPPITCH_GROUP_PASSWORD);
  if (env.POPPITCH_ADMIN_PASSWORD) out.adminPassword = hashPassword(env.POPPITCH_ADMIN_PASSWORD);
  if (env.POPPITCH_API_TOKEN) out.apiToken = sha256(env.POPPITCH_API_TOKEN);
  if (env.POPPITCH_SESSION_KEY) out.sessionKey = env.POPPITCH_SESSION_KEY;
  if (env.POPPITCH_PUBLIC_URL) out.publicUrl = env.POPPITCH_PUBLIC_URL.replace(/\/$/, "");
  if (env.POPPITCH_ADMIN_EMAILS)
    out.admins = env.POPPITCH_ADMIN_EMAILS.split(",")
      .map((x) => x.trim())
      .filter(Boolean)
      .map((x) => {
        const [a, b] = x.includes("=") ? x.split("=") : ["", x];
        return a!.trim() ? { singer: a!.trim(), email: b!.trim() } : { email: b!.trim() };
      });
  if (env.POPPITCH_MAIL_HOST && env.POPPITCH_MAIL_FROM)
    out.mail = {
      host: env.POPPITCH_MAIL_HOST,
      port: Number(env.POPPITCH_MAIL_PORT || 25),
      from: env.POPPITCH_MAIL_FROM,
      ...(env.POPPITCH_MAIL_FROM_NAME ? { fromName: env.POPPITCH_MAIL_FROM_NAME } : {}),
      ...(env.POPPITCH_MAIL_USER
        ? { user: env.POPPITCH_MAIL_USER, pass: env.POPPITCH_MAIL_PASS ?? "" }
        : {}),
    };
  return out;
}

const LINK_MINUTES = 15;
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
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
  /** settings that could not be written (read-only config.json), kept in memory */
  private overlay: Secrets = {};
  private failures = new Map<string, { n: number; until: number }>();

  /** `dir`: the login data (links.json); `configFile`: config.json (default <dir>/config.json). */
  constructor(dir: string, configFile = join(dir, "config.json")) {
    mkdirSync(dir, { recursive: true });
    this.file = configFile;
    this.linksFile = join(dir, "links.json");
    if (!this.secrets().sessionKey)
      this.update({ sessionKey: randomBytes(32).toString("base64url") });
  }

  secrets(): Secrets {
    try {
      const m = statSync(this.file).mtimeMs;
      if (m !== this.cache.mtime)
        this.cache = { mtime: m, secrets: JSON.parse(readFileSync(this.file, "utf8")) as Secrets };
    } catch {
      this.cache = { mtime: -1, secrets: {} };
    }
    return Object.keys(this.overlay).length
      ? { ...this.cache.secrets, ...this.overlay }
      : this.cache.secrets;
  }

  /** Dev and tests: sets secrets from plain values, hashed. */
  setPasswords(plain: { group?: string; admin?: string; api?: string }): void {
    const patch: Secrets = {};
    if (plain.group) patch.groupPassword = hashPassword(plain.group);
    if (plain.admin) patch.adminPassword = hashPassword(plain.admin);
    if (plain.api) patch.apiToken = sha256(plain.api);
    this.update(patch);
  }

  /**
   * Merges settings into config.json (written atomically, owner-only). Returns false when the
   * file cannot be written (read-only mount): the settings are then kept in memory for this run.
   */
  update(patch: Secrets): boolean {
    const s = { ...this.secrets(), ...patch };
    try {
      writeFileSync(this.file + ".tmp", JSON.stringify(s, null, 2) + "\n", { mode: 0o600 });
      renameSync(this.file + ".tmp", this.file);
      this.cache.mtime = -1;
      return true;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== "EROFS" && code !== "EACCES" && code !== "EPERM" && code !== "ENOENT") throw e;
      this.overlay = { ...this.overlay, ...patch };
      return false;
    }
  }

  /**
   * Secrets still missing (first start, or only some given): generates them, keeps their hashes
   * and returns them in plain, to be shown once in the server log.
   */
  firstStart(): { group?: string; admin?: string; api?: string; kept: boolean } | null {
    const s = this.secrets();
    const words = ["chorus", "refrain", "harmony", "tempo", "melody", "unison", "canon", "tutti"];
    const plain: { group?: string; admin?: string; api?: string } = {};
    const fields: Secrets = {};
    if (!s.groupPassword) {
      plain.group = `${words[randomInt(words.length)]}-${randomInt(1000, 10000)}`;
      fields.groupPassword = hashPassword(plain.group);
    }
    if (!s.adminPassword) {
      plain.admin = randomBytes(12).toString("base64url");
      fields.adminPassword = hashPassword(plain.admin);
    }
    if (!s.apiToken) {
      plain.api = randomBytes(32).toString("base64url");
      fields.apiToken = sha256(plain.api);
    }
    if (!Object.keys(fields).length) return null;
    return { ...plain, kept: this.update(fields) };
  }

  /** Whether the request carries the API token (Authorization: Bearer …). */
  apiToken(req: IncomingMessage): boolean {
    const authz = req.headers.authorization;
    if (!authz?.startsWith("Bearer ")) return false;
    const ip = this.throttle(req);
    const want = this.secrets().apiToken;
    const got = sha256(authz.slice(7).trim());
    if (want && want.length === got.length && timingSafeEqual(Buffer.from(want), Buffer.from(got)))
      return true;
    return this.failed(ip, "Jeton d'API incorrect");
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
    // In the language of the app that asked (cookie set by the app), French otherwise.
    const en = cookies(req).poppitch_lang === "en";
    const txt = en
      ? {
          subject: `${app}: your admin link`,
          open: `To open the admin access of ${app}, open this link in the browser where you want to be admin:`,
          button: "Become admin on this device",
          once: `It works only once and for ${LINK_MINUTES} minutes. You then stay admin on this device, as with the password.`,
          ignore: "If you did not ask for anything, ignore this message.",
        }
      : {
          subject: `${app} : ton lien admin`,
          open: `Pour ouvrir l'accès admin de ${app}, ouvre ce lien dans le navigateur où tu veux être admin :`,
          button: "Devenir admin sur cet appareil",
          once: `Il ne marche qu'une fois et pendant ${LINK_MINUTES} minutes. Tu restes ensuite admin sur cet appareil, comme avec le mot de passe.`,
          ignore: "Si tu n'as rien demandé, ignore ce message.",
        };
    try {
      await sendMail(s.mail!, {
        to: email,
        subject: txt.subject,
        text: `${txt.open}\n\n${link}\n\n${txt.once}\n${txt.ignore}\n`,
        html:
          `<p>${txt.open}</p>` +
          `<p><a href="${link}" style="display:inline-block;padding:10px 16px;background:#e0457b;color:#fff;border-radius:8px;text-decoration:none">${txt.button}</a></p>` +
          `<p style="color:#666;font-size:13px">${txt.once}<br>${txt.ignore}</p>`,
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
