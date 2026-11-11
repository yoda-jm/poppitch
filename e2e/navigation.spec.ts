import { expect, test } from "@playwright/test";
import { initSettings } from "./helpers";

test.beforeEach(async ({ page }) => initSettings(page));

test("navigate in the song: arrow keys, wheel / trackpad, timeline, back to start", async ({
  page,
}) => {
  await page.goto("/#/practice/basic-satb/soprano");
  await page.getByRole("button", { name: /Écouter/ }).waitFor();
  const measure = page.locator(".p-title .meta");
  await expect(measure).toContainText("mes. 1");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(measure).toContainText("mes. 3");
  await page.keyboard.press("ArrowLeft");
  await expect(measure).toContainText("mes. 2");
  await page.getByRole("button", { name: "Revenir au début" }).click();
  await expect(measure).toContainText("mes. 1");
  // Horizontal trackpad swipe on the notes moves forward in time.
  const stage = page.locator(".p-stage canvas");
  await stage.hover();
  await page.mouse.wheel(600, 0);
  await expect(measure).not.toContainText("mes. 1");
  // Clicking near the end of the timeline jumps there.
  const track = page.locator(".tl-track");
  const box = (await track.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.97, box.y + box.height / 2);
  await expect(measure).not.toContainText("mes. 1");
  await page.getByRole("button", { name: "Mesure suivante" }).click();
  await page.keyboard.press("Home");
  await expect(measure).toContainText("mes. 1");
});
