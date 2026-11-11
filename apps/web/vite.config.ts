import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const ROOT = resolve(__dirname, "../..");

const MIME: Record<string, string> = {
  ".json": "application/json",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".ogg": "audio/ogg",
  ".opus": "audio/ogg",
  ".flac": "audio/flac",
  ".wav": "audio/wav",
};

/** Serves POPPITCH_ARRANGEMENTS_DIR under /arrangements in dev and preview (with range support). */
function arrangements(dir: string): Plugin {
  const handler = (
    req: { url?: string; headers: Record<string, string | string[] | undefined> },
    res: import("node:http").ServerResponse,
    next: () => void,
  ) => {
    const url = (req.url ?? "").split("?")[0]!;
    if (!url.startsWith("/arrangements/")) return next();
    const rel = normalize(decodeURIComponent(url.slice("/arrangements/".length)));
    if (rel.startsWith("..") || rel.includes("\0")) {
      res.statusCode = 400;
      return res.end();
    }
    const file = join(dir, rel);
    if (!existsSync(file) || !statSync(file).isFile()) {
      res.statusCode = 404;
      return res.end("Not found");
    }
    const size = statSync(file).size;
    res.setHeader("Content-Type", MIME[extname(file)] ?? "application/octet-stream");
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", "no-cache");
    const range =
      typeof req.headers.range === "string" ? /bytes=(\d*)-(\d*)/.exec(req.headers.range) : null;
    if (range) {
      const start = range[1] ? Number(range[1]) : 0;
      const end = range[2] ? Number(range[2]) : size - 1;
      res.statusCode = 206;
      res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
      res.setHeader("Content-Length", String(end - start + 1));
      createReadStream(file, { start, end }).pipe(res);
      return;
    }
    res.setHeader("Content-Length", String(size));
    createReadStream(file).pipe(res);
  };
  return {
    name: "poppitch-arrangements",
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
      arrangements(resolve(ROOT, env.POPPITCH_ARRANGEMENTS_DIR || "out/arrangements")),
    ],
    server,
    preview: server,
    worker: { format: "es" },
    build: { target: "es2022", sourcemap: true },
  };
});
