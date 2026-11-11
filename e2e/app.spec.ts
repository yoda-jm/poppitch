import { expect, test } from "@playwright/test";
import { collectErrors, initSettings, leavePractice } from "./helpers";

test("first run shows the welcome screen", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Bienvenue/ })).toBeVisible();
  await page.getByRole("button", { name: "Plus tard" }).click();
  await expect(page.getByRole("heading", { name: "Morceaux" })).toBeVisible();
});

test.describe("with settings", () => {
  test.beforeEach(async ({ page }) => initSettings(page));

  test("songs list, part choice and navigation without console errors", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto("/");
    await expect(page.getByText("E2E Drone")).toBeVisible();
    await expect(page.getByText("Basic SATB")).toBeVisible();
    await page.getByText("Basic SATB").click();
    await page.getByRole("button", { name: "Tenor" }).click();
    await expect(page).toHaveURL(/#\/practice\/basic-satb\/tenor/);
    await expect(page.getByRole("heading", { name: "Basic SATB" })).toBeVisible();
    // Practice is full screen: the back button returns to the songs and their navigation.
    await leavePractice(page);
    for (const name of ["Mes prises", "Réglages", "Calibrer", "Morceaux"]) {
      await page.getByRole("navigation").getByRole("link", { name }).click();
    }
    expect(errors).toEqual([]);
  });

  test("listen: playback advances through the measures, stop works", async ({ page }) => {
    await page.goto("/#/practice/e2e-drone/alto");
    await page.getByRole("button", { name: /Écouter/ }).click();
    await expect(page.getByText(/mes\. 2/)).toBeVisible({ timeout: 6000 });
    await page.getByRole("button", { name: /Arrêter/ }).click();
    await expect(page.getByRole("button", { name: /Écouter/ })).toBeVisible();
  });

  test("diagnostics page reports the audio capabilities", async ({ page }) => {
    await page.goto("/#/diagnostics");
    await page.getByRole("button", { name: "Analyser" }).click();
    await expect(page.getByText("AudioWorklet")).toBeVisible();
    await expect(page.getByText(/Hz$/)).toBeVisible();
  });

  test("settings: pitch tolerance in cents, default ±30, bands shown, persisted", async ({
    page,
  }) => {
    await page.goto("/#/settings");
    const slider = page.getByRole("slider", { name: /Justesse tolérée/ });
    await expect(slider).toHaveValue("30");
    await expect(page.getByText("± 30 cents")).toBeVisible();
    await expect(
      page.getByText(/juste ≤ 15 ¢ · acceptable ≤ 30 ¢ · à corriger ≤ 50 ¢/),
    ).toBeVisible();
    await slider.fill("20");
    await expect(page.getByText("± 20 cents")).toBeVisible();
    await page.screenshot({ path: "test-results/settings-tolerance.png", fullPage: true });
    await page.reload();
    await expect(page.getByRole("slider", { name: /Justesse tolérée/ })).toHaveValue("20");
  });

  test("settings: delete all data", async ({ page }) => {
    await page.goto("/#/settings");
    await page.getByRole("button", { name: "Effacer toutes mes données" }).click();
    await page.getByRole("button", { name: "Confirmer" }).click();
    await expect(page.getByText("Toutes tes données ont été effacées.")).toBeVisible();
    const left = await page.evaluate(async () => {
      const dbs = (await indexedDB.databases?.()) ?? [];
      return {
        dbs: dbs.map((d) => d.name),
        ls: Object.keys(localStorage).filter((k) => k.startsWith("poppitch")),
      };
    });
    expect(left.dbs).not.toContain("poppitch");
  });
});
