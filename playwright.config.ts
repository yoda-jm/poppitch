import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

const MEDIA = join(import.meta.dirname, "e2e/.media");
const fakeMic = (file: string) => [
  "--use-fake-device-for-media-stream",
  "--use-fake-ui-for-media-stream",
  `--use-file-for-fake-audio-capture=${join(MEDIA, file)}`,
  "--autoplay-policy=no-user-gesture-required",
];

export default defineConfig({
  testDir: "e2e",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:5174",
    permissions: ["microphone"],
    // The tests read the French interface (the app follows the browser language otherwise).
    locale: "fr-FR",
    storageState: join(import.meta.dirname, "e2e/.signed-in.json"),
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "in-tune",
      testMatch:
        /app\.spec\.ts|lang\.spec\.ts|intune\.spec\.ts|slow\.spec\.ts|replay\.spec\.ts|send\.spec\.ts|navigation\.spec\.ts|login\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        channel: "chrome",
        launchOptions: { args: fakeMic("voice-a3.wav") },
      },
    },
    {
      name: "flat",
      testMatch: /flat\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        channel: "chrome",
        launchOptions: { args: fakeMic("voice-a3-flat60.wav") },
      },
    },
    {
      name: "vibrato",
      testMatch: /vibrato\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        channel: "chrome",
        launchOptions: { args: fakeMic("voice-a3-vibrato.wav") },
      },
    },
  ],
  webServer: {
    command: "npm run dev -w @poppitch/web -- --port 5174 --host localhost --strictPort",
    url: "http://localhost:5174",
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      POPPITCH_ARRANGEMENTS_DIR: "e2e/.packages",
      POPPITCH_UPLOADS_DIR: "e2e/.uploads",
      POPPITCH_AUTH_DIR: "e2e/.auth",
      POPPITCH_GROUP_PASSWORD: "e2e-group",
      POPPITCH_ADMIN_PASSWORD: "e2e-admin",
      POPPITCH_DEV_HTTPS_CERT: "",
      POPPITCH_DEV_HTTPS_KEY: "",
      POPPITCH_DEV_HOST: "localhost",
    },
  },
});
