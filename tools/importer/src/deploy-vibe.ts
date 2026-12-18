#!/usr/bin/env node
/**
 * npm run deploy:vibe -- [--no-build] [--prune] [--rollback] [--no-verify]
 *
 * One-shot deployment to a "manifest" app platform: a host where a privileged timer turns
 * `<root>/workspace/<folder>/.deploy.json` into a container behind a TLS reverse proxy
 * (https://<name>.<domain>), and mounts `<root>/appdata/<name>` at the manifest's `data` path.
 *
 * Steps (idempotent, safe to re-run):
 *   1. check SSH access and the platform layout;
 *   2. publish the app release, the packages and the login secrets into <root>/appdata/<name>
 *      (publish.ts --no-image; secrets from .env, generated there if missing);
 *   3. register the app: image context (Dockerfile + server/) + .deploy.json in
 *      <root>/workspace/<name>;
 *   4. run the platform's publisher now instead of waiting for its timer;
 *   5. verify the route: the app is public, the songs need the login (group password, then a
 *      name), and the TLS certificate.
 *
 * Settings (.env): POPPITCH_VIBE_HOST (ssh target), POPPITCH_VIBE_ROOT (platform folder),
 * POPPITCH_VIBE_DOMAIN (apps domain), POPPITCH_VIBE_NAME (default "poppitch"),
 * POPPITCH_GROUP_PASSWORD, POPPITCH_ADMIN_PASSWORD, POPPITCH_SESSION_KEY, POPPITCH_API_TOKEN
 * (generated if missing),
 * and for admin links by e-mail the POPPITCH_ADMIN_EMAILS / POPPITCH_MAIL_* of login-secrets.ts.
 */
import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { env, loadEnv } from "./env";
import { run, runOk } from "./exec";

const ROOT = resolve(import.meta.dirname, "../../..");
/** Owner of the platform workspace (the sandbox user). */
const WORKSPACE_OWNER = "1000:1000";

const q = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
const step = (s: string) => console.log(`\n== ${s}`);

function inherit(cmd: string, args: string[], extraEnv: NodeJS.ProcessEnv = {}): Promise<void> {
  return new Promise((ok, ko) => {
    const c = spawn(cmd, args, {
      stdio: "inherit",
      cwd: ROOT,
      env: { ...process.env, ...extraEnv },
    });
    c.on("error", ko);
    c.on("close", (code) => (code === 0 ? ok() : ko(new Error(`${cmd} exited with ${code}`))));
  });
}

async function main(): Promise<number> {
  loadEnv(ROOT);
  const args = process.argv.slice(2);
  const host = env("POPPITCH_VIBE_HOST", "");
  const root = env("POPPITCH_VIBE_ROOT", "");
  const domain = env("POPPITCH_VIBE_DOMAIN", "");
  const name = env("POPPITCH_VIBE_NAME", "poppitch");
  if (!host || !root || !domain) {
    console.error("Set POPPITCH_VIBE_HOST, POPPITCH_VIBE_ROOT and POPPITCH_VIBE_DOMAIN in .env.");
    return 2;
  }
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name)) {
    console.error(`Invalid POPPITCH_VIBE_NAME: ${name}`);
    return 2;
  }
  const data = join(root, "appdata", name);
  const ws = join(root, "workspace", name);
  const fqdn = `${name}.${domain}`;
  const ssh = async (cmd: string) =>
    (await runOk("ssh", ["-o", "BatchMode=yes", host, cmd])).stdout.trim();

  if (args.includes("--rollback")) {
    await inherit("npx", ["tsx", "tools/importer/src/publish.ts", "--rollback"], {
      POPPITCH_DEPLOY_HOST: host,
      POPPITCH_DEPLOY_PATH: data,
    });
    return 0;
  }

  step(`Platform check (${host})`);
  await ssh(`test -x ${q(join(root, "publish.sh"))} && test -d ${q(join(root, "workspace"))}`);
  console.log("ok");

  step("Release + packages");
  await inherit(
    "npx",
    [
      "tsx",
      "tools/importer/src/publish.ts",
      "--no-image",
      ...args.filter((a) => a === "--no-build" || a === "--prune"),
    ],
    {
      POPPITCH_DEPLOY_HOST: host,
      POPPITCH_DEPLOY_PATH: data,
      POPPITCH_PUBLIC_URL: env("POPPITCH_PUBLIC_URL", `https://${fqdn}`),
    },
  );

  step("Register the app");
  const ctx = mkdtempSync(join(tmpdir(), "poppitch-vibe-"));
  try {
    writeFileSync(
      join(ctx, ".deploy.json"),
      JSON.stringify(
        {
          name,
          subdomain: name,
          type: "dockerfile",
          dir: ".",
          port: 8080,
          public: true,
          data: "/srv/poppitch",
        },
        null,
        2,
      ) + "\n",
    );
    writeFileSync(
      join(ctx, "README.md"),
      [
        "# PopPitch (managed from outside)",
        "",
        "This folder is overwritten by the PopPitch deploy script (`npm run deploy:vibe` in the",
        "PopPitch repository). Do not edit it here: changes would be lost on the next deploy.",
        "The app and its songs are served from the platform's data store, not from this folder.",
        "",
      ].join("\n"),
    );
    copyFileSync(join(ROOT, "deploy/Dockerfile"), join(ctx, "Dockerfile"));
    cpSync(join(ROOT, "apps/server/src"), join(ctx, "server"), { recursive: true });
    chmodSync(ctx, 0o755);
    await runOk("rsync", ["-a", "--delete", `${ctx}/`, `${host}:${ws}/`]);
  } finally {
    rmSync(ctx, { recursive: true, force: true });
  }
  await ssh(`chown -R ${WORKSPACE_OWNER} ${q(ws)}`);
  console.log(`${ws} -> https://${fqdn}`);

  step("Publish on the platform");
  const viaUnit =
    (
      await run("ssh", [
        "-o",
        "BatchMode=yes",
        host,
        "systemctl cat vibe-publish.service >/dev/null 2>&1",
      ])
    ).code === 0;
  // The unit serializes with the timer (a oneshot already running is waited for).
  await inherit("ssh", [
    "-o",
    "BatchMode=yes",
    host,
    viaUnit
      ? "systemctl start vibe-publish.service && journalctl -u vibe-publish.service -n 15 --no-pager -o cat"
      : `cd ${q(root)} && ./publish.sh`,
  ]);

  if (args.includes("--no-verify")) return 0;
  step("Verify");
  // Runs on the host, against the local reverse proxy (curl --resolve), with a cookie jar.
  const url = (path: string) => q(`https://${fqdn}${path}`);
  const curl = (args: string, insecure = true, input?: string) =>
    run(
      "ssh",
      [
        "-o",
        "BatchMode=yes",
        host,
        `curl -s ${insecure ? "-k" : ""} --max-time 10 --resolve ${q(`${fqdn}:443:127.0.0.1`)} ${args}`,
      ],
      input !== undefined ? { input } : {},
    ).then((r) => r.stdout.trim());
  const status = (path: string, extra = "") =>
    curl(`-o /dev/null -w '%{http_code}' ${extra} ${url(path)}`);
  let code = "";
  for (let i = 0; i < 30; i++) {
    code = await status("/healthz");
    if (code === "200") break;
    await new Promise((r) => setTimeout(r, 4000));
  }
  console.log(`/healthz: ${code} (expected 200)`);
  if (code !== "200")
    throw new Error("The route does not answer as expected; see the platform logs.");
  const checks: [string, string, string][] = [
    ["/", "", "200"],
    ["/arrangements/index.json", "", "401"],
  ];
  for (const [p, extra, want] of checks) {
    const c = await status(p, extra);
    console.log(`${p} without login: ${c} (expected ${want})`);
    if (c !== want) throw new Error(`Unexpected status for ${p}`);
  }
  // The whole login: group password, the list of names, pick the first one, read the songs.
  const jar = `/tmp/poppitch-verify-${process.pid}`;
  try {
    const login = await curl(
      `-c ${jar} -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' --data-binary @- ${url("/api/login")}`,
      true,
      JSON.stringify({ password: env("POPPITCH_GROUP_PASSWORD", "") }),
    );
    console.log(`login with the group password: ${login} (expected 200)`);
    if (login !== "200") throw new Error("The group password is refused");
    const list = JSON.parse((await curl(`-b ${jar} ${url("/api/singers")}`)) || "{}") as {
      singers?: { id: string }[];
    };
    const first = list.singers?.[0];
    console.log(`names in the list: ${list.singers?.length ?? 0}`);
    if (first) {
      await curl(
        `-b ${jar} -c ${jar} -o /dev/null -H 'Content-Type: application/json' --data-binary ${q(JSON.stringify({ id: first.id }))} ${url("/api/me/singer")}`,
      );
      const c = await status("/arrangements/index.json", `-b ${jar}`);
      console.log(`/arrangements/index.json signed in: ${c} (expected 200)`);
      if (c !== "200") throw new Error("Songs not reachable once signed in");
    } else {
      console.log("(no names yet: add them in the app's Admin page with the admin password)");
    }
  } finally {
    await run("ssh", ["-o", "BatchMode=yes", host, `rm -f ${jar}`]);
  }
  let tls = "";
  for (let i = 0; i < 15; i++) {
    tls = await curl(`-o /dev/null -w '%{http_code}' ${url("/healthz")}`, false);
    if (tls === "200") break;
    await new Promise((r) => setTimeout(r, 4000));
  }
  console.log(
    tls === "200"
      ? "TLS certificate: valid"
      : "TLS certificate: not valid yet (issuance can take a minute; re-run later to check)",
  );
  console.log(`\nDone: https://${fqdn}`);
  return 0;
}

main().then(
  (c) => process.exit(c),
  (e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
