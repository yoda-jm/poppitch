import { expect, test } from "@playwright/test";
import { checkTake, initSettings } from "./helpers";

test.beforeEach(async ({ page }) => initSettings(page));

test("check: a voice 60 cents flat is described as clearly flat, never as a wrong note", async ({
  page,
}) => {
  await checkTake(page);
  const summary = page.locator(".summary");
  await expect(summary).toContainText("à travailler");
  await page.locator(".chip.st-toWork").first().click();
  await expect(page.locator(".note-detail")).toContainText("nettement basse");
  await expect(page.locator(".note-detail")).not.toContainText("Ressemble à la note");
});
