import type { Page } from "@playwright/test";

export async function initSettings(page: Page, patch: Record<string, unknown> = {}): Promise<void> {
  await page.addInitScript((p) => {
    if (!localStorage.getItem("poppitch.settings.v1")) {
      localStorage.setItem(
        "poppitch.settings.v1",
        JSON.stringify({ welcomed: true, countInBars: 0, ...p }),
      );
    }
  }, patch);
}

export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  return errors;
}

/** Runs a full Check take on the drone fixture and waits for the report. */
export async function checkTake(page: Page, whilePlaying?: () => Promise<void>): Promise<string[]> {
  await page.goto("/#/practice/e2e-drone/alto");
  await page.getByRole("button", { name: "Voir ma voix" }).click();
  await page.getByText("micro actif").waitFor();
  const requests: string[] = [];
  page.on("request", (r) => requests.push(`${r.method()} ${r.url()}`));
  await page.getByRole("button", { name: /Vérifier/ }).click();
  if (whilePlaying) await whilePlaying();
  await page.getByRole("heading", { name: "Résumé" }).waitFor({ timeout: 90_000 });
  return requests;
}

/** Leaves the full-screen practice view with its back button. */
export async function leavePractice(page: Page): Promise<void> {
  await page.getByRole("link", { name: "Retour" }).first().click();
  await page.getByRole("navigation").waitFor();
}
