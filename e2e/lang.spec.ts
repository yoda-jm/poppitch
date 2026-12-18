import { expect, test } from "@playwright/test";
import { initSettings } from "./helpers";

test.describe("language", () => {
  test.use({ locale: "en-US" });
  test.beforeEach(async ({ page }) => initSettings(page));

  test("follows the browser language, and the drop-down switches it (kept on the device)", async ({
    page,
  }) => {
    await page.goto("/");
    const nav = page.getByRole("navigation");
    await expect(nav.getByRole("link", { name: "Songs" })).toBeVisible();
    await page.locator(".app-head .lang-switch").click();
    await page.getByRole("menuitemradio", { name: "Français" }).click();
    await expect(nav.getByRole("link", { name: "Morceaux" })).toBeVisible();
    await page.reload();
    await expect(nav.getByRole("link", { name: "Morceaux" })).toBeVisible();
  });
});
