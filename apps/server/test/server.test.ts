import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PopPitchServer, slug } from "../src/app.ts";

let dir: string;
let server: Server;
let base: string;
let app: PopPitchServer;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "poppitch-server-"));
  for (const d of ["arrangements/song", "web/assets"]) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, "arrangements/index.json"), '{"songs":[]}');
  writeFileSync(join(dir, "arrangements/song/import-report.json"), "{}");
  writeFileSync(join(dir, "web/index.html"), "<!doctype html><title>PopPitch</title>");
  writeFileSync(join(dir, "web/assets/app-1.js"), "x".repeat(4000));
  app = new PopPitchServer({
    authDir: join(dir, "auth"),
    arrangementsDir: join(dir, "arrangements"),
    uploadsDir: join(dir, "uploads"),
    webDir: join(dir, "web"),
  });
  app.auth.setPasswords({ group: "chorale-1234", admin: "admin-pw" });
  app.singers.add("Alice");
  app.singers.add("Chef", undefined, true);
  server = createServer((req, res) => void app.handle(req, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

/** A client keeping the session cookie. */
function client() {
  let cookie = "";
  return async (path: string, init: RequestInit = {}, body?: unknown) => {
    const r = await fetch(base + path, {
      ...init,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...(init.headers as Record<string, string>),
      },
      body: body !== undefined ? JSON.stringify(body) : init.body,
    });
    const set = r.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0]!;
    return r;
  };
}

const alice = () => app.singers.all().find((s) => s.name === "Alice")!;
const chef = () => app.singers.all().find((s) => s.name === "Chef")!;

describe("login: group password, then pick a name", () => {
  it("the app is public, the songs are not", async () => {
    const c = client();
    expect((await c("/")).status).toBe(200);
    expect((await c("/practice/x")).status).toBe(200);
    expect((await c("/arrangements/index.json")).status).toBe(401);
    expect((await c("/api/me")).status).toBe(401);
  });

  it("wrong password is refused; the group password opens a session without a name", async () => {
    const c = client();
    expect((await c("/api/login", { method: "POST" }, { password: "nope" })).status).toBe(401);
    const r = await c("/api/login", { method: "POST" }, { password: "chorale-1234" });
    expect(await r.json()).toEqual({ ok: true, admin: false });
    expect(await (await c("/api/me")).json()).toEqual({ singer: null, admin: false });
    expect((await c("/arrangements/index.json")).status).toBe(409);
    const names = (await (await c("/api/singers")).json()) as { singers: { name: string }[] };
    expect(names.singers.map((s) => s.name)).toEqual(["Alice", "Chef"]);
    await c("/api/me/singer", { method: "POST" }, { id: alice().id });
    expect(((await (await c("/api/me")).json()) as { singer: { name: string } }).singer.name).toBe(
      "Alice",
    );
    expect((await c("/arrangements/index.json")).status).toBe(200);
    expect((await c("/arrangements/song/import-report.json")).status).toBe(404);
    expect((await c("/arrangements/..%2fauth%2fconfig.json")).status).toBe(404);
    // Only the admin adds names, and singers cannot manage them.
    expect((await c("/api/me/singer", { method: "POST" }, { name: "Bob" })).status).toBe(403);
    expect((await c("/api/singers", { method: "POST" }, { name: "Bob" })).status).toBe(403);
    // Change name, then log out.
    await c("/api/me/singer", { method: "DELETE" });
    expect((await c("/arrangements/index.json")).status).toBe(409);
    await c("/api/logout", { method: "POST" });
    expect((await c("/api/me")).status).toBe(401);
  });

  it("an admin's name gives admin rights only with the admin password", async () => {
    const c = client();
    await c("/api/login", { method: "POST" }, { password: "chorale-1234" });
    await c("/api/me/singer", { method: "POST" }, { id: chef().id });
    expect(((await (await c("/api/me")).json()) as { admin: boolean }).admin).toBe(false);
    await c("/api/me/singer", { method: "DELETE" });
    const bad = await c("/api/me/singer", { method: "POST" }, { id: chef().id, password: "x" });
    expect(bad.status).toBe(401);
    await c("/api/me/singer", { method: "POST" }, { id: chef().id, password: "admin-pw" });
    expect(((await (await c("/api/me")).json()) as { admin: boolean }).admin).toBe(true);
    const add = await c("/api/singers", { method: "POST" }, { name: "  Bob   B. " });
    expect(add.status).toBe(201);
    const bob = ((await add.json()) as { singer: { id: string; name: string } }).singer;
    expect(bob.name).toBe("Bob B.");
    const ren = await c(`/api/singers/${bob.id}`, { method: "PATCH" }, { name: "alice" });
    expect(ren.status).toBe(409);
    expect((await c(`/api/singers/${bob.id}`, { method: "DELETE" })).status).toBe(200);
  });

  it("a forged or tampered cookie is ignored", async () => {
    const r = await fetch(`${base}/api/me`, {
      headers: { cookie: "pps=eyJzIjpudWxsLCJhIjoxLCJlIjo5OTk5OTk5OTk5OTk5fQ.AAAA" },
    });
    expect(r.status).toBe(401);
  });

  it("sent takes are stored under the singer's name, write-only", async () => {
    const c = client();
    expect(
      (await c("/uploads/2026-12-06-abcdef12.zip", { method: "PUT", body: "zip" })).status,
    ).toBe(401);
    await c("/api/login", { method: "POST" }, { password: "chorale-1234" });
    await c("/api/me/singer", { method: "POST" }, { id: alice().id });
    expect(
      (await c("/uploads/2026-12-06-abcdef12.zip", { method: "PUT", body: "zip" })).status,
    ).toBe(201);
    expect((await c("/uploads/2026-12-06-abcdef12.zip")).status).toBe(405);
    expect((await c("/uploads/x.y.zip", { method: "PUT", body: "zip" })).status).toBe(400);
    expect(readdirSync(join(dir, "uploads"))).toEqual(["alice--2026-12-06-abcdef12.zip"]);
  });

  it("too many wrong passwords are throttled", async () => {
    const c = client();
    let last = 0;
    for (let i = 0; i < 10; i++)
      last = (await c("/api/login", { method: "POST" }, { password: "wrong" })).status;
    expect(last).toBe(429);
  });

  it("assets: long cache, gzip for text", async () => {
    const r = await fetch(`${base}/assets/app-1.js`, { headers: { "accept-encoding": "gzip" } });
    expect(r.headers.get("cache-control")).toContain("immutable");
    expect(r.headers.get("content-encoding")).toBe("gzip");
    expect((await r.text()).length).toBe(4000);
  });
});

describe("slug", () => {
  it("makes a file-name part of a name", () => {
    expect(slug("Hélène M.")).toBe("helene-m");
    expect(slug("…")).toBe("x");
  });
});
