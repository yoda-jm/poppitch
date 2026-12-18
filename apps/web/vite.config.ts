import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { PopPitchServer } from "../server/src/app.ts";

const ROOT = resolve(__dirname, "../..");

/**
 * The production server's requests (login API, song packages, take drop box) in dev and
 * preview: the same code (apps/server), with dev secrets and data folders.
 */
function poppitchServer(o: {
  authDir: string;
  arrangementsDir: string;
  uploadsDir: string;
  group: string;
  admin: string;
  api: string;
}): Plugin {
  const app = new PopPitchServer({
    authDir: o.authDir,
    arrangementsDir: o.arrangementsDir,
    uploadsDir: o.uploadsDir,
    webDir: null,
  });
  app.auth.setPasswords({ group: o.group, admin: o.admin, api: o.api });
  const handler = (
    req: import("node:http").IncomingMessage,
    res: import("node:http").ServerResponse,
    next: () => void,
  ) => {
    const p = (req.url ?? "").split("?")[0]!;
    if (!/^\/(api|arrangements|uploads)\//.test(p)) return next();
    void app.handle(req, res);
  };
  return {
    name: "poppitch-server",
    configureServer(server) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ROOT, "");
  const cert = env.POPPITCH_DEV_HTTPS_CERT ? resolve(ROOT, env.POPPITCH_DEV_HTTPS_CERT) : "";
  const key = env.POPPITCH_DEV_HTTPS_KEY ? resolve(ROOT, env.POPPITCH_DEV_HTTPS_KEY) : "";
  const https =
    cert && key && existsSync(cert) && existsSync(key)
      ? { cert: readFileSync(cert), key: readFileSync(key) }
      : undefined;
  if (!https) {
    console.log(
      "[poppitch] No HTTPS certificate configured: the microphone only works on http://localhost. See docs/dev-setup.md.",
    );
  }
  const server = {
    host: env.POPPITCH_DEV_HOST || "localhost",
    port: Number(env.POPPITCH_DEV_PORT || 5173),
    https,
  };
  return {
    envDir: ROOT,
    plugins: [
      react(),
      poppitchServer({
        authDir: resolve(ROOT, env.POPPITCH_AUTH_DIR || "out/dev-auth"),
        arrangementsDir: resolve(ROOT, env.POPPITCH_ARRANGEMENTS_DIR || "out/arrangements"),
        uploadsDir: resolve(ROOT, env.POPPITCH_UPLOADS_DIR || "out/uploads"),
        // Dev: the real passwords from .env when set, so the login looks like production.
        group: env.POPPITCH_GROUP_PASSWORD || "dev",
        admin: env.POPPITCH_ADMIN_PASSWORD || "admin",
        api: env.POPPITCH_API_TOKEN || "dev",
      }),
    ],
    server,
    preview: server,
    worker: { format: "es" },
    build: { target: "es2022", sourcemap: true },
  };
});
