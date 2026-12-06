#!/usr/bin/env node
/**
 * npm run publish:server -- [--dry-run] [--rollback] [--prune] [--no-build] [--no-image]
 *
 * Layout under POPPITCH_DEPLOY_PATH (on POPPITCH_DEPLOY_HOST via SSH, or locally if the host is empty):
 *   releases/<timestamp>/   app builds (last 5 kept)
 *   current -> releases/…   atomic switch, served by the PopPitch server (apps/server)
 *   arrangements/           generated packages (never deleted unless --prune)
 *   auth/config.json        login secrets (hashes, from .env; see login-secrets.ts)
 *   auth/singers.json       the names singers pick from (managed in the app by the admins)
 *   uploads/                takes sent by singers (written by the server)
 *   image/                  Dockerfile + server/ (for docker compose build)
 *   docker-compose.yml
 *
 * --no-image: only publish the release and the packages (the platform builds the image itself,
 * e.g. `npm run deploy:vibe`).
 */
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { env } from "./env";
import { loginConfig } from "./login-secrets";
import { run, runOk } from "./exec";

const ROOT = resolve(import.meta.dirname, "../../..");

async function main(): Promise<number> {
  const args = new Set(process.argv.slice(2));
  const host = env("POPPITCH_DEPLOY_HOST", "");
  const base = env("POPPITCH_DEPLOY_PATH", "");
  if (!base) {
    console.error("POPPITCH_DEPLOY_PATH is not set (.env).");
    return 2;
  }
  const dry = args.has("--dry-run");
  const remote = (p: string) => (host ? `${host}:${p}` : p);
  const sh = async (cmd: string) => {
    if (dry) {
      console.log(`[dry-run] ${host ? `ssh ${host} ` : ""}${cmd}`);
      return "";
    }
    const r = host ? await runOk("ssh", [host, cmd]) : await runOk("sh", ["-c", cmd]);
    return r.stdout.trim();
  };
  const q = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;

  if (args.has("--rollback")) {
    const list = (await sh(`ls -1 ${q(join(base, "releases"))} | sort`))
      .split("\n")
      .filter(Boolean);
    const cur = (await sh(`readlink ${q(join(base, "current"))} || true`)).split("/").pop();
    const i = list.indexOf(cur ?? "");
    if (i <= 0) {
      console.error("No previous release to roll back to.");
      return 1;
    }
    const prev = list[i - 1]!;
    await sh(
      `ln -sfn ${q(join("releases", prev))} ${q(join(base, "current.tmp"))} && mv -T ${q(join(base, "current.tmp"))} ${q(join(base, "current"))}`,
    );
    console.log(`Rolled back to ${prev}.`);
    return 0;
  }

  if (!args.has("--no-build")) await runOk("npm", ["run", "-s", "build"], { cwd: ROOT });
  const dist = join(ROOT, "apps/web/dist/");
  const arrangements = resolve(ROOT, env("POPPITCH_ARRANGEMENTS_DIR", "./out/arrangements")) + "/";
  if (!existsSync(join(dist, "index.html"))) throw new Error("No app build in apps/web/dist");
  if (!existsSync(join(arrangements, "index.json")))
    throw new Error(`No index.json in ${arrangements}`);
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "");
  const release = join(base, "releases", stamp);
  const withImage = !args.has("--no-image");
  await sh(
    `mkdir -p ${q(join(base, "releases"))} ${q(join(base, "arrangements"))}` +
      (withImage ? ` ${q(join(base, "image"))}` : ""),
  );
  const rsync = async (src: string, dst: string, extra: string[]) => {
    const a = [
      "-a",
      "--human-readable",
      "--stats",
      ...(dry ? ["--dry-run"] : []),
      ...extra,
      src,
      remote(dst),
    ];
    const r = await run("rsync", a);
    if (r.code !== 0) throw new Error(`rsync failed: ${r.stderr}`);
    const line = r.stdout.split("\n").find((l) => l.startsWith("Total transferred file size"));
    console.log(`${dst}: ${line ?? "done"}`);
  };
  await rsync(
    dist,
    release + "/",
    existsSync(dist) ? [`--link-dest=${join(base, "current")}/`] : [],
  );
  await rsync(arrangements, join(base, "arrangements") + "/", [
    "--exclude=.failed/",
    "--exclude=.tmp-*",
    "--exclude=import-report.json",
    ...(args.has("--prune") ? ["--delete"] : []),
  ]);
  if (withImage) {
    await rsync(join(ROOT, "deploy/Dockerfile"), join(base, "image/Dockerfile"), []);
    await rsync(join(ROOT, "apps/server/src") + "/", join(base, "image/server") + "/", [
      "--delete",
    ]);
    await rsync(join(ROOT, "deploy/docker-compose.yml"), join(base, "docker-compose.yml"), []);
  }
  // Login secrets (hashes only), sent on stdin. The server (uid 1000) re-reads them on change.
  const auth = join(base, "auth");
  const write = `mkdir -p ${q(auth)} && (umask 077 && cat > ${q(join(auth, "config.json.tmp"))}) && mv ${q(join(auth, "config.json.tmp"))} ${q(join(auth, "config.json"))} && (chown -R 1000:1000 ${q(auth)} 2>/dev/null || true)`;
  if (dry) console.log(`[dry-run] write ${auth}/config.json`);
  else if (host) await runOk("ssh", [host, write], { input: loginConfig(ROOT) });
  else await runOk("sh", ["-c", write], { input: loginConfig(ROOT) });
  console.log(`${auth}/config.json: login secrets written`);
  await sh(
    `ln -sfn ${q(join("releases", stamp))} ${q(join(base, "current.tmp"))} && mv -T ${q(join(base, "current.tmp"))} ${q(join(base, "current"))}`,
  );
  await sh(`cd ${q(join(base, "releases"))} && ls -1 | sort | head -n -5 | xargs -r rm -rf`);
  console.log(`${dry ? "[dry-run] " : ""}Published release ${stamp}.`);
  return 0;
}

main().then(
  (c) => process.exit(c),
  (e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
