import { expect, test } from "@playwright/test";
import { checkTake, initSettings } from "./helpers";

// The drone fixture is one sustained pitch, so a take sung at 75 % is still in tune: this checks
// that slowed renders load, the pass runs at the chosen speed and the analysis maps it back.
test.beforeEach(async ({ page }) => initSettings(page, { playbackRate: 0.75 }));

test("check at 75 %: slowed renders load and an in-tune voice is reported in tune", async ({
  page,
}) => {
  await checkTake(page, async () => {
    await expect(page.getByText("tour à 75 %")).toBeVisible({ timeout: 10_000 });
  });
  const summary = page.locator(".summary");
  await expect(summary).toContainText("notes analysables");
  const pct = Number((await summary.locator(".stat-value").first().innerText()).replace(/\D/g, ""));
  expect(pct).toBeGreaterThanOrEqual(75);
  await expect(page.getByText(/75 %/).first()).toBeVisible();
});
