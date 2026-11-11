import { expect, test } from "@playwright/test";
import { checkTake, initSettings, leavePractice } from "./helpers";

test.beforeEach(async ({ page }) => initSettings(page));

test("check: an in-tune fake voice is reported in tune, with no network during the take (I06-A4)", async ({
  page,
}) => {
  const requests = await checkTake(page);
  const summary = page.locator(".summary");
  await expect(summary).toContainText("notes analysables");
  const pct = Number((await summary.locator(".stat-value").first().innerText()).replace(/\D/g, ""));
  expect(pct).toBeGreaterThanOrEqual(75);
  await expect(summary).toContainText("Timing non calibré");
  // Privacy (I06-R5): nothing is sent anywhere during the take. In dev mode the worker's
  // own source modules may still be fetched (same-origin GETs of code), never data.
  const suspicious = requests.filter(
    (r) => !r.startsWith("GET http://localhost:5174/") || r.includes("/arrangements/"),
  );
  expect(suspicious).toEqual([]);

  // The take is saved locally (I08).
  await leavePractice(page);
  await page.getByRole("navigation").getByRole("link", { name: "Mes prises" }).click();
  await expect(page.getByText("E2E Drone")).toBeVisible();
  await page.getByRole("link", { name: /E2E Drone/ }).click();
  await expect(page.getByRole("heading", { name: "Résumé" })).toBeVisible();
});
