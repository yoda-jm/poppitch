import { expect, test } from "@playwright/test";
import { checkTake, initSettings } from "./helpers";

// A take sung at 100 % replayed at 60 %: the accompaniment is rendered in the browser from the
// MIDI (no published 60 % file) and the recorded voice is slowed down by Signalsmith Stretch.
test.beforeEach(async ({ page }) => initSettings(page, { playbackRate: 1 }));

test("replay my take at 60 %: rendered accompaniment, stretched voice", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await checkTake(page);
  await page.getByLabel(/Réécouter à/).selectOption("0.6");
  await expect(page.getByText(/Ta voix est ralentie/)).toBeVisible();
  await page.getByRole("button", { name: /Réécouter toute ma prise/ }).click();
  await expect(page.getByText("tour à 60 %")).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await expect(page.locator(".banner.error, .card.error")).toHaveCount(0);
  expect(errors).toEqual([]);
});
