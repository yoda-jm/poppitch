import { expect, test, type Page } from "@playwright/test";
import { checkTake, initSettings } from "./helpers";

// The drone fixture is one sustained pitch, so a take sung slowed down is still in tune: this
// checks that the slowed tracks are ready, the pass runs at the chosen speed and the analysis
// maps it back.
async function checkAt(page: Page, pct: number) {
  await checkTake(page, async () => {
    await expect(page.getByText(`tour à ${pct} %`)).toBeVisible({ timeout: 20_000 });
  });
  const summary = page.locator(".summary");
  await expect(summary).toContainText("notes analysables");
  const score = Number(
    (await summary.locator(".stat-value").first().innerText()).replace(/\D/g, ""),
  );
  expect(score).toBeGreaterThanOrEqual(75);
  await expect(page.getByText(new RegExp(`${pct} %`)).first()).toBeVisible();
}

test.describe("75 %", () => {
  test.beforeEach(async ({ page }) => initSettings(page, { playbackRate: 0.75 }));
  test("check at 75 %: slowed renders load and an in-tune voice is reported in tune", async ({
    page,
  }) => checkAt(page, 75));
});

test.describe("60 %", () => {
  test.beforeEach(async ({ page }) => initSettings(page, { playbackRate: 0.6 }));
  test("check at 60 %: a speed without a published file is rendered from the MIDI and still in tune", async ({
    page,
  }) => checkAt(page, 60));
});

test("speed stepper changes the speed by 5 %", async ({ page }) => {
  await initSettings(page, { playbackRate: 1 });
  await page.goto("/#/practice/e2e-drone/alto");
  const value = page.getByRole("button", { name: /Vitesse : 100 %/ });
  await expect(value).toBeVisible();
  await page.getByRole("button", { name: "Ralentir" }).click();
  await expect(page.getByRole("button", { name: /Vitesse : 95 %/ })).toBeVisible();
  await page.keyboard.press("-");
  await expect(page.getByRole("button", { name: /Vitesse : 90 %/ })).toBeVisible();
  await page.getByRole("button", { name: /Vitesse : 90 %/ }).click();
  await expect(page.getByRole("button", { name: /Vitesse : 100 %/ })).toBeVisible();
});
