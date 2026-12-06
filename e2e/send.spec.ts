import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { unzipSync, strFromU8 } from "fflate";
import { checkTake, initSettings, leavePractice } from "./helpers";

const UPLOADS = join(import.meta.dirname, ".uploads");

test.beforeEach(async ({ page }) => initSettings(page));

test("a take is sent to the organiser's drop box only on an explicit click", async ({ page }) => {
  rmSync(UPLOADS, { recursive: true, force: true });
  await checkTake(page);
  expect(existsSync(UPLOADS)).toBe(false); // nothing leaves the device on its own
  await leavePractice(page);
  await page.getByRole("navigation").getByRole("link", { name: "Mes prises" }).click();
  await page.getByRole("button", { name: "Envoyer mes prises à l’organisateur" }).click();
  await page.getByRole("textbox").fill("test e2e");
  await page.getByRole("button", { name: "Envoyer", exact: true }).click();
  await expect(page.getByText("1 prise(s) envoyée(s). Merci !")).toBeVisible();
  const files = readdirSync(UPLOADS);
  expect(files).toHaveLength(1);
  // Stored under the name the singer picked at login.
  expect(files[0]).toMatch(/^alice--/);
  const zip = unzipSync(new Uint8Array(readFileSync(join(UPLOADS, files[0]!))));
  const sent = JSON.parse(strFromU8(zip["sent.json"]!)) as {
    comment: string;
    singer: string;
    takes: unknown[];
  };
  expect(sent.comment).toBe("test e2e");
  expect(sent.singer).toBe("Alice");
  expect(sent.takes).toHaveLength(1);
  expect(Object.keys(zip).some((k) => k.endsWith("/take.json"))).toBe(true);
});

test("from the report, the take is sent with its audio even when audio is not kept", async ({
  page,
}) => {
  rmSync(UPLOADS, { recursive: true, force: true });
  await checkTake(page);
  await page
    .getByRole("button", { name: "Envoyer cette prise à l’organisateur (avec l’audio)" })
    .click();
  await page.getByRole("button", { name: "Envoyer", exact: true }).click();
  await expect(page.getByText("1 prise(s) envoyée(s). Merci !")).toBeVisible();
  const files = readdirSync(UPLOADS);
  expect(files).toHaveLength(1);
  const zip = unzipSync(new Uint8Array(readFileSync(join(UPLOADS, files[0]!))));
  const sent = JSON.parse(strFromU8(zip["sent.json"]!)) as { takes: { audio: boolean }[] };
  expect(sent.takes[0]!.audio).toBe(true);
  const pcm = Object.keys(zip).find((k) => k.endsWith("/audio.pcm16"));
  expect(pcm).toBeDefined();
  expect(zip[pcm!]!.length).toBeGreaterThan(100_000);
  // Not kept locally: the saved take has no audio.
  await leavePractice(page);
  await page.getByRole("navigation").getByRole("link", { name: "Mes prises" }).click();
  await expect(page.getByText("avec audio")).toHaveCount(0);
});
