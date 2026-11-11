import { expect, test } from "@playwright/test";
import { initSettings } from "./helpers";

test.beforeEach(async ({ page }) => initSettings(page));

test("check: an in-tune voice with a ±50 cent vibrato lights the notes live and is reported in tune", async ({
  page,
}) => {
  await page.goto("/#/practice/e2e-drone/alto");
  await page.getByRole("button", { name: "Voir ma voix" }).click();
  await page.getByText("micro actif").waitFor();
  await page.getByRole("button", { name: /Vérifier/ }).click();
  await page.waitForTimeout(6000);
  await page.locator("canvas").first().screenshot({ path: "test-results/vibrato-live.png" });
  await page.getByRole("heading", { name: "Résumé" }).waitFor({ timeout: 90_000 });
  const summary = page.locator(".summary");
  const pct = Number((await summary.locator(".stat-value").first().innerText()).replace(/\D/g, ""));
  expect(pct).toBeGreaterThanOrEqual(75);
});
