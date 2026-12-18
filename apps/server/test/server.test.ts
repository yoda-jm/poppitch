import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createTcpServer } from "node:net";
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
  app.auth.setPasswords({ group: "chorale-1234", admin: "admin-pw", api: "api-token-1" });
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

describe("admin link by e-mail", () => {
  it("single use, then the session is admin; the password stays as a fallback", async () => {
    const mails: string[] = [];
    const smtp = createTcpServer((s) => {
      s.write("220 test ESMTP\r\n");
      let data = false;
      let buf = "";
      s.on("data", (d) => {
        buf += d.toString();
        for (;;) {
          if (data) {
            const e = buf.indexOf("\r\n.\r\n");
            if (e < 0) return;
            mails.push(buf.slice(0, e));
            buf = buf.slice(e + 5);
            data = false;
            s.write("250 queued\r\n");
            continue;
          }
          const i = buf.indexOf("\r\n");
          if (i < 0) return;
          const l = buf.slice(0, i);
          buf = buf.slice(i + 2);
          if (/^EHLO/i.test(l)) s.write("250-test\r\n250 8BITMIME\r\n");
          else if (/^DATA/i.test(l)) {
            data = true;
            s.write("354 go\r\n");
          } else if (/^QUIT/i.test(l)) s.end("221 bye\r\n");
          else s.write("250 ok\r\n");
        }
      });
    });
    await new Promise<void>((r) => smtp.listen(0, "127.0.0.1", r));
    try {
      const c = client();
      expect(await (await c("/api/auth")).json()).toEqual({ magicLink: false });
      const cfgFile = join(dir, "auth", "config.json");
      const cfg = JSON.parse(readFileSync(cfgFile, "utf8")) as object;
      writeFileSync(
        cfgFile,
        JSON.stringify({
          ...cfg,
          publicUrl: "https://app.test",
          mail: {
            host: "127.0.0.1",
            port: (smtp.address() as AddressInfo).port,
            from: "app@test.example",
          },
          admins: [{ singer: "Chef", email: "chef+app@mail.test" }],
        }),
      );
      await new Promise((r) => setTimeout(r, 20));
      expect(await (await c("/api/auth")).json()).toEqual({ magicLink: true });
      // an address that is not an admin's: same answer, no mail
      expect(
        (await c("/api/admin/link", { method: "POST" }, { email: "x@mail.test" })).status,
      ).toBe(200);
      expect(mails.length).toBe(0);
      await c("/api/login", { method: "POST" }, { password: "chorale-1234" });
      const r = await c("/api/admin/link", { method: "POST" }, { singerId: chef().id });
      expect(r.status).toBe(200);
      expect(((await r.json()) as { sentTo: string }).sentTo).toMatch(/^c•+@mail\.test$/);
      expect(mails.length).toBe(1);
      expect(mails[0]).toMatch(/^Message-ID: <[0-9a-f]+@test\.example>$/m);
      const text = Buffer.from(
        mails[0]!
          .split(
            "Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n",
          )[1]!
          .split("--")[0]!
          .replace(/\s/g, ""),
        "base64",
      ).toString("utf8");
      const token = /https:\/\/app\.test\/#\/admin-link\/([A-Za-z0-9_-]+)/.exec(text)?.[1];
      expect(token).toBeTruthy();
      // this browser has a session without a name: it becomes admin, with the admin's name
      expect((await c("/api/admin/link/redeem", { method: "POST" }, { token })).status).toBe(200);
      const me = (await (await c("/api/me")).json()) as {
        admin: boolean;
        singer: { name: string };
      };
      expect(me.admin).toBe(true);
      expect(me.singer.name).toBe("Chef");
      // single use
      const d = client();
      expect((await d("/api/admin/link/redeem", { method: "POST" }, { token })).status).toBe(401);
      expect((await d("/api/me")).status).toBe(401);
      expect(readFileSync(join(dir, "auth", "links.json"), "utf8")).not.toContain(token!);
    } finally {
      smtp.close();
    }
  });
});

describe("publishing API (npm run upload)", () => {
  const api = (path: string, init: RequestInit = {}, token = "api-token-1") =>
    fetch(`${base}/api/packages${path}`, {
      ...init,
      headers: { authorization: `Bearer ${token}` },
    });

  it("needs the API token; a session is not enough", async () => {
    expect((await fetch(`${base}/api/packages`)).status).toBe(401);
    expect((await api("", {}, "wrong")).status).toBe(401);
    const c = client();
    await c("/api/login", { method: "POST" }, { password: "admin-pw" });
    expect((await c("/api/packages")).status).toBe(401);
  });

  it("writes, lists with sha256, deletes; index.json stays", async () => {
    expect((await api("/demo/manifest.json", { method: "PUT", body: "{}" })).status).toBe(201);
    expect((await api("/demo/audio/full.mp3", { method: "PUT", body: "abc" })).status).toBe(201);
    expect((await api("/index.json", { method: "PUT", body: '{"songs":[]}' })).status).toBe(201);
    const { files } = (await (await api("")).json()) as {
      files: Record<string, { size: number; sha256: string }>;
    };
    expect(files["demo/audio/full.mp3"]).toEqual({
      size: 3,
      sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    });
    expect(readFileSync(join(dir, "arrangements/demo/manifest.json"), "utf8")).toBe("{}");
    expect((await api("/demo/audio/full.mp3", { method: "DELETE" })).status).toBe(200);
    expect((await api("/demo", { method: "DELETE" })).status).toBe(200);
    expect(readdirSync(join(dir, "arrangements")).sort()).toEqual(["index.json", "song"]);
    expect((await api("/index.json", { method: "DELETE" })).status).toBe(400);
  });

  it("refuses paths outside the songs and dotfiles", async () => {
    for (const p of ["/demo/.hidden", "/%2e%2e/x", "/demo/%2e%2e%2f%2e%2e%2fx", "/a%2fb"])
      expect([400, 404]).toContain((await api(p, { method: "PUT", body: "x" })).status);
    expect(readdirSync(dir)).not.toContain("x");
  });
});

describe("song settings (groups, part labels, sung or not)", () => {
  it("the admin sets them, singers read them, the importer gets them with the API token", async () => {
    const admin = client();
    await admin("/api/login", { method: "POST" }, { password: "admin-pw" });
    const body = {
      group: "  Golden ",
      parts: { solo: { label: " Solo  1 ", singable: true }, koto: { singable: false }, x: {} },
      junk: 1,
    };
    const put = await admin("/api/songs/golden-qteam/settings", { method: "PUT" }, body);
    expect(put.status).toBe(200);
    const want = {
      group: "Golden",
      parts: { solo: { label: "Solo 1", singable: true }, koto: { singable: false } },
    };
    expect(await put.json()).toEqual({ settings: want });
    expect((await admin("/api/songs/x/settings", { method: "PUT" }, { parts: [] })).status).toBe(
      400,
    );

    const singer = client();
    await singer("/api/login", { method: "POST" }, { password: "chorale-1234" });
    expect((await singer("/api/songs/settings")).status).toBe(409);
    await singer("/api/me/singer", { method: "POST" }, { id: alice().id });
    expect(await (await singer("/api/songs/settings")).json()).toEqual({
      settings: { "golden-qteam": want },
    });
    expect((await singer("/api/songs/golden-qteam/settings", { method: "PUT" }, {})).status).toBe(
      403,
    );

    const list = await fetch(`${base}/api/packages`, {
      headers: { authorization: "Bearer api-token-1" },
    });
    expect(((await list.json()) as { settings: unknown }).settings).toEqual({
      "golden-qteam": want,
    });
    // Empty settings remove the entry.
    await admin("/api/songs/golden-qteam/settings", { method: "PUT" }, {});
    expect(app.songs.all()).toEqual({});
  });
});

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
