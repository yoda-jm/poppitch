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

test("a click on the keyboard plays and lights that key, without moving in the song", async ({
  page,
}) => {
  await page.goto("/#/practice/basic-satb/soprano");
  await page.getByRole("button", { name: /Écouter/ }).waitFor();
  const measure = page.locator(".p-title .meta");
  await page.keyboard.press("ArrowRight");
  await expect(measure).toContainText("mes. 2");
  const canvas = page.locator(".p-stage canvas");
  const box = (await canvas.boundingBox())!;
  // A point of a white key (right part of the keyboard, clear of the black keys).
  const x = 40;
  const y = box.height * 0.5;
  const pixel = () =>
    canvas.evaluate(
      (c: HTMLCanvasElement, [px, py]) => {
        const r = c.getBoundingClientRect();
        const k = c.width / r.width;
        return Array.from(
          c
            .getContext("2d")!
            .getImageData(px * k, py * k, 1, 1)
            .data.slice(0, 3),
        );
      },
      [x, y] as const,
    );
  await page.waitForTimeout(800); // let the vertical zoom settle
  const before = await pixel();
  await page.mouse.click(box.x + x, box.y + y);
  await expect.poll(pixel).not.toEqual(before);
  await expect(measure).toContainText("mes. 2");
});
