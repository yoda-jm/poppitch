import { existsSync } from "node:fs";
import { resolve } from "node:path";

let loaded = false;

/** Loads .env from the repo root (if present) once. Real environment variables win. */
export function loadEnv(root = process.cwd()): void {
  if (loaded) return;
  loaded = true;
  const p = resolve(root, ".env");
  if (existsSync(p)) process.loadEnvFile(p);
}

export function env(name: string, fallback: string): string {
  loadEnv();
  const v = process.env[name];
  return v !== undefined && v !== "" ? v : fallback;
}

export interface ImporterConfig {
  tracksDir: string;
  overridesDir: string;
  arrangementsDir: string;
  mscore: string;
  fluidsynth: string;
  ffmpeg: string;
  lame: string;
  soundfont: string;
  voiceProgram: number;
}

export function config(): ImporterConfig {
  return {
    tracksDir: resolve(env("POPPITCH_TRACKS_DIR", "./tracks")),
    overridesDir: resolve(env("POPPITCH_OVERRIDES_DIR", "./tracks/overrides")),
    arrangementsDir: resolve(env("POPPITCH_ARRANGEMENTS_DIR", "./out/arrangements")),
    mscore: env("POPPITCH_MSCORE_BIN", "mscore"),
    fluidsynth: env("POPPITCH_FLUIDSYNTH_BIN", "fluidsynth"),
    ffmpeg: env("POPPITCH_FFMPEG_BIN", "ffmpeg"),
    lame: env("POPPITCH_LAME_BIN", "lame"),
    soundfont: env("POPPITCH_SOUNDFONT", "/usr/share/sounds/sf2/FluidR3_GM.sf2"),
    voiceProgram: Number(env("POPPITCH_VOICE_PROGRAM", "0")),
  };
}
