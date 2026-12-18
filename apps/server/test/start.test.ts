import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Auth, checkPassword, configFromEnv, sha256 } from "../src/auth.ts";

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "poppitch-start-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) {
    try {
      chmodSync(d, 0o700);
    } catch {
      /* gone */
    }
    rmSync(d, { recursive: true, force: true });
  }
});

describe("server configuration from the environment", () => {
  it("hashes the secrets, reads *_FILE, parses admins and mail", () => {
    const d = tmp();
    writeFileSync(join(d, "admin"), "from-a-file\n");
    const c = configFromEnv({
      POPPITCH_GROUP_PASSWORD: "group-1",
      POPPITCH_ADMIN_PASSWORD_FILE: join(d, "admin"),
      POPPITCH_API_TOKEN: "tok",
      POPPITCH_PUBLIC_URL: "https://choir.example/",
      POPPITCH_ADMIN_EMAILS: "Chef=chef@mail.test, x@mail.test",
      POPPITCH_MAIL_HOST: "smtp.mail.test",
      POPPITCH_MAIL_FROM: "app@mail.test",
    });
    expect(checkPassword("group-1", c.groupPassword)).toBe(true);
    expect(checkPassword("from-a-file", c.adminPassword)).toBe(true);
    expect(c.apiToken).toBe(sha256("tok"));
    expect(c.publicUrl).toBe("https://choir.example");
    expect(c.admins).toEqual([
      { singer: "Chef", email: "chef@mail.test" },
      { email: "x@mail.test" },
    ]);
    expect(c.mail).toEqual({ host: "smtp.mail.test", port: 25, from: "app@mail.test" });
    expect(configFromEnv({})).toEqual({});
  });

  it("first start: generates the missing secrets once, keeps only hashes", () => {
    const d = tmp();
    const auth = new Auth(join(d, "auth"));
    const g = auth.firstStart()!;
    expect(g.kept).toBe(true);
    expect(g.group).toMatch(/^[a-z]+-\d{4}$/);
    const saved = JSON.parse(readFileSync(join(d, "auth/config.json"), "utf8")) as Record<
      string,
      string
    >;
    expect(checkPassword(g.group!, saved.groupPassword)).toBe(true);
    expect(checkPassword(g.admin!, saved.adminPassword)).toBe(true);
    expect(saved.apiToken).toBe(sha256(g.api!));
    expect(JSON.stringify(saved)).not.toContain(g.admin!);
    expect(new Auth(join(d, "auth")).firstStart()).toBeNull();
  });

  it("only the missing ones are generated", () => {
    const d = tmp();
    const auth = new Auth(join(d, "auth"));
    auth.update(configFromEnv({ POPPITCH_GROUP_PASSWORD: "mine" }));
    const g = auth.firstStart()!;
    expect(g.group).toBeUndefined();
    expect(g.admin).toBeTruthy();
  });

  it("a config.json in its own read-only folder: settings kept in memory", () => {
    const d = tmp();
    const conf = join(d, "conf");
    rmSync(conf, { force: true });
    const cfgDir = mkdtempSync(join(d, "c-"));
    chmodSync(cfgDir, 0o500);
    const auth = new Auth(join(d, "auth"), join(cfgDir, "config.json"));
    expect(auth.update(configFromEnv({ POPPITCH_GROUP_PASSWORD: "ro" }))).toBe(false);
    expect(checkPassword("ro", auth.secrets().groupPassword)).toBe(true);
    expect(auth.secrets().sessionKey).toBeTruthy();
    chmodSync(cfgDir, 0o700);
  });
});
