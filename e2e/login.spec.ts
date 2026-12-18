import { expect, test } from "@playwright/test";
import { collectErrors, initSettings } from "./helpers";

// Signed out: the group password, then pick a name (I09-R1).
test.use({ storageState: { cookies: [], origins: [] } });
test.beforeEach(async ({ page }) => initSettings(page));

test("sign in with the group password, pick a name, change name, log out", async ({ page }) => {
  const errors = collectErrors(page);
  // The songs are not reachable without a session.
  expect((await page.request.get("/arrangements/index.json")).status()).toBe(401);
  await page.goto("/");
  const pw = page.getByLabel("Mot de passe du groupe");
  await pw.fill("nope");
  await page.getByRole("button", { name: "Entrer" }).click();
  await expect(page.getByRole("alert")).toHaveText("Mot de passe incorrect");
  await pw.fill("e2e-group");
  // The eye button shows what was typed, and hides it again.
  await expect(pw).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Afficher le mot de passe" }).click();
  await expect(pw).toHaveAttribute("type", "text");
  await expect(pw).toHaveValue("e2e-group");
  await page.getByRole("button", { name: "Masquer le mot de passe" }).click();
  await expect(pw).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Entrer" }).click();
  await expect(page.getByRole("heading", { name: "Qui es-tu ?" })).toBeVisible();
  // An ordinary singer cannot pick a name that is not in the list, nor see Admin.
  await page.getByLabel("Ton nom").selectOption({ label: "Alice" });
  await page.getByRole("button", { name: "C’est moi" }).click();
  await expect(page.getByRole("button", { name: "Alice ▾" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Morceaux" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Admin" })).toHaveCount(0);
  // Change name, then log out from the settings.
  await page.getByRole("button", { name: "Alice ▾" }).click();
  await expect(page.getByRole("heading", { name: "Qui es-tu ?" })).toBeVisible();
  await page.getByRole("button", { name: "Se déconnecter" }).click();
  await expect(page.getByLabel("Mot de passe du groupe")).toBeVisible();
  expect(errors.filter((e) => !/401|409/.test(e))).toEqual([]);
});

test("an admin's name with the admin password manages the names", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Mot de passe du groupe").fill("e2e-group");
  await page.getByRole("button", { name: "Entrer" }).click();
  await page.getByLabel("Ton nom").selectOption({ label: "Chef" });
  await page.getByLabel("Mot de passe admin (facultatif)").fill("e2e-admin");
  await page.getByRole("button", { name: "C’est moi" }).click();
  await page.getByRole("link", { name: "Admin" }).click();
  await expect(page.getByRole("heading", { name: "Les noms" })).toBeVisible();
  const name = `Test ${Date.now() % 100000}`;
  await page.getByPlaceholder("Ajouter un nom").fill(name);
  await page.getByRole("button", { name: "Ajouter" }).click();
  await expect(page.getByText(name, { exact: true })).toBeVisible();
  page.once("dialog", (d) => void d.accept());
  await page
    .getByRole("listitem")
    .filter({ hasText: name })
    .getByRole("button", { name: "Supprimer" })
    .click();
  await expect(page.getByText(name, { exact: true })).toHaveCount(0);
});

test("an admin groups versions of a song, renames and hides parts", async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto("/");
  await page.getByLabel("Mot de passe du groupe").fill("e2e-group");
  await page.getByRole("button", { name: "Entrer" }).click();
  await page.getByLabel("Ton nom").selectOption({ label: "Chef" });
  await page.getByLabel("Mot de passe admin (facultatif)").fill("e2e-admin");
  await page.getByRole("button", { name: "C’est moi" }).click();
  await page.getByRole("link", { name: "Admin" }).click();
  const pick = page.getByLabel("Choisir un morceau");
  const save = page.getByRole("button", { name: "Enregistrer" });
  await pick.selectOption({ label: "Basic SATB" });
  await page.getByLabel("Groupe", { exact: true }).fill("Démo");
  await page.getByLabel("Nom affiché de Soprano").fill("Sopranos");
  await page.getByLabel("Alto à chanter").uncheck();
  await save.click();
  await expect(page.getByRole("status")).toHaveText("Enregistré.");
  await pick.selectOption({ label: "E2E Drone" });
  await page.getByLabel("Groupe", { exact: true }).fill("Démo");
  await save.click();
  await expect(page.getByRole("status")).toHaveText("Enregistré.");

  await page.getByRole("navigation").getByRole("link", { name: "Morceaux" }).click();
  await page.getByRole("button", { name: /Démo\s*2 versions/ }).click();
  await expect(page.getByText("Basic SATB")).toBeVisible();
  await expect(page.getByText("E2E Drone")).toBeVisible();
  const satb = page.getByRole("listitem").filter({ hasText: "Basic SATB" }).last();
  await expect(satb.getByRole("button", { name: "Sopranos" })).toBeVisible();
  await expect(satb.getByRole("button", { name: "Alto", exact: true })).toHaveCount(0);

  // Back as it was, for the other tests.
  for (const id of ["basic-satb", "e2e-drone"])
    expect((await page.request.put(`/api/songs/${id}/settings`, { data: {} })).status()).toBe(200);
  expect(errors.filter((e) => !/401|409/.test(e))).toEqual([]);
});
