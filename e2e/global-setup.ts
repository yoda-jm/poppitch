import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodeWav, renderVoice } from "@poppitch/core";
import { config } from "../tools/importer/src/env";
import { importScore, rebuildIndex } from "../tools/importer/src/import";
import { Auth, COOKIE } from "../apps/server/src/auth.ts";
import { Singers } from "../apps/server/src/singers.ts";

const ROOT = join(import.meta.dirname, "..");
export const PACKAGES = join(ROOT, "e2e/.packages");
export const MEDIA = join(ROOT, "e2e/.media");
/** Login data of the dev server under test (see playwright.config.ts). */
export const AUTH = join(ROOT, "e2e/.auth");
/** Browser state with a signed-in singer, used by every test unless it opts out. */
export const SIGNED_IN = join(ROOT, "e2e/.signed-in.json");
export const E2E_GROUP_PASSWORD = "e2e-group";

export default async function globalSetup(): Promise<void> {
  mkdirSync(PACKAGES, { recursive: true });
  mkdirSync(MEDIA, { recursive: true });
  const cfg = { ...config(), arrangementsDir: PACKAGES, overridesDir: join(PACKAGES, "none") };
  for (const f of ["e2e-drone", "basic-satb"]) {
    if (existsSync(join(PACKAGES, f, "manifest.json"))) continue;
    const r = await importScore(cfg, join(ROOT, "fixtures/scores", `${f}.musicxml`), {
      audio: true,
      allowOffset: false,
    });
    if (r.status === "error") throw new Error(`E2E fixture ${f} failed: ${r.errors.join("; ")}`);
  }
  await rebuildIndex(cfg);
  // Names to pick from, and a session already signed in as the first one.
  const auth = new Auth(AUTH);
  const singers = new Singers(AUTH);
  const alice = singers.add("Alice");
  singers.add("Chef", undefined, true);
  const exp = Date.now() + 86400_000;
  writeFileSync(
    SIGNED_IN,
    JSON.stringify({
      cookies: [
        {
          name: COOKIE,
          value: auth.cookieValue({ singerId: alice.id, admin: false, exp }),
          domain: "localhost",
          path: "/",
          expires: Math.round(exp / 1000),
          httpOnly: true,
          secure: false,
          sameSite: "Lax",
        },
      ],
      origins: [],
    }),
  );
  // Fake microphone signals: a sustained A3 (in tune), the same 60 cents flat, and in tune with
  // a ±50 cent vibrato at 5.5 Hz.
  const sr = 48000;
  for (const [name, midi] of [
    ["voice-a3.wav", () => 57],
    ["voice-a3-flat60.wav", () => 56.4],
    ["voice-a3-vibrato.wav", (t: number) => 57 + 0.5 * Math.sin(2 * Math.PI * 5.5 * t)],
  ] as const) {
    const x = renderVoice({
      sampleRate: sr,
      duration: 60,
      segments: [{ start: 0, end: 60, midi, amp: 0.25 }],
      noise: 0.0005,
    });
    writeFileSync(join(MEDIA, name), encodeWav(x, sr));
  }
}
