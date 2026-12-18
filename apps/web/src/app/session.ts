import type { SongSettings, SongSettingsMap } from "@poppitch/schema";
/**
 * The choir's login (same model as PopRecord): the group password opens a session, then the
 * singer picks their name; admins manage the names. The server keeps the session in a cookie.
 */
import { useSyncExternalStore } from "react";
import { tServer } from "../i18n/i18n";

export interface Singer {
  id: string;
  name: string;
  color: string;
  admin: boolean;
}

export interface Me {
  singer: Singer | null;
  admin: boolean;
}

/** null: not checked yet; "out": not signed in; "offline": the server could not be reached. */
export type SessionState = Me | null | "out" | "offline";

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

let state: SessionState = null;
const listeners = new Set<() => void>();
function set(s: SessionState): void {
  state = s;
  for (const l of listeners) l();
}

export function useSession(): SessionState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
}

export function currentSinger(): Singer | null {
  return state && typeof state === "object" ? state.singer : null;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: body !== undefined ? { "Content-Type": "application/json" } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = (await r.json().catch(() => ({}))) as { error?: string };
  if (!r.ok) throw new ApiError(r.status, tServer(data.error ?? `HTTP ${r.status}`));
  return data as T;
}

/** Asks the server who this device is. */
export async function refreshSession(): Promise<void> {
  try {
    set(await call<Me>("GET", "/api/me"));
  } catch (e) {
    set(e instanceof ApiError && e.status === 401 ? "out" : "offline");
  }
}

/**
 * fetch for the protected files (songs, drop box): a 401/409 means the session ended or lost
 * its name, so the login screens come back.
 */
export async function authFetch(input: string, init?: RequestInit): Promise<Response> {
  const r = await fetch(input, { credentials: "same-origin", ...init });
  if (r.status === 401 || r.status === 409) void refreshSession();
  return r;
}

export const session = {
  async login(password: string): Promise<void> {
    await call("POST", "/api/login", { password });
    await refreshSession();
  },
  async logout(): Promise<void> {
    await call("POST", "/api/logout");
    set("out");
  },
  async elevate(password: string): Promise<void> {
    await call("POST", "/api/admin", { password });
    await refreshSession();
  },
  authOptions: () => call<{ magicLink: boolean }>("GET", "/api/auth"),
  /** an admin link by e-mail: to the address of this admin name, or to this address if it is an admin's */
  adminLink: (b: { singerId?: string; email?: string }) =>
    call<{ ok: true; sentTo: string | null }>("POST", "/api/admin/link", b),
  async redeemAdminLink(token: string): Promise<void> {
    await call("POST", "/api/admin/link/redeem", { token });
    await refreshSession();
  },
  async pickSinger(id: string, password?: string): Promise<void> {
    await call("POST", "/api/me/singer", password ? { id, password } : { id });
    await refreshSession();
  },
  async forgetSinger(): Promise<void> {
    await call("DELETE", "/api/me/singer");
    await refreshSession();
  },
  singers: () => call<{ singers: Singer[] }>("GET", "/api/singers").then((r) => r.singers),
  addSinger: (name: string, admin = false) =>
    call<{ singer: Singer }>("POST", "/api/singers", { name, admin }),
  patchSinger: (id: string, patch: Partial<Omit<Singer, "id">>) =>
    call<{ singer: Singer }>("PATCH", `/api/singers/${encodeURIComponent(id)}`, patch),
  deleteSinger: (id: string) => call("DELETE", `/api/singers/${encodeURIComponent(id)}`),
  songSettings: () =>
    call<{ settings: SongSettingsMap }>("GET", "/api/songs/settings").then((r) => r.settings),
  putSongSettings: (id: string, s: SongSettings) =>
    call<{ settings: SongSettings }>("PUT", `/api/songs/${encodeURIComponent(id)}/settings`, s),
};
