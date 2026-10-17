import { test, expect, type Page } from '@playwright/test';

/**
 * The cookbook (CookbookManager.tsx; delete texts since 3276k; 3372l test
 * gap): recipes stand sorted with their ingredient count, and deleting one
 * asks twice NAMING the recipe („Rezept „…“ löschen?", then „„…“ ist danach
 * aus deinem Kochbuch weg."), then only that recipe is gone.
 */

const M = "/tests/misc-screens.mount.ts";
async function load(page: Page): Promise<void> {
  await page.goto("/");
  await page.evaluate(async (m) => {
    try { await import(m); } catch (e) {
      throw new Error(`Mount helper not loadable — does the dev server serve this work folder? ${String(e)}`);
    }
  }, M);
}
const HOST = "#misc-host";

test('sorted rows; deleting asks twice by name and removes only that recipe', async ({ page }) => {
  await load(page);
  await page.evaluate(async (m) => (await import(m)).mountCookbook(), M);
  const sheet = page.getByRole('dialog', { name: 'Kochbuch' });
  await expect(sheet).toContainText('Spaghetti');
  const text = await sheet.innerText();
  expect(text.indexOf('Apfelkuchen')).toBeLessThan(text.indexOf('Spaghetti'));
  await expect(sheet).toContainText('2 Zutaten');

  const row = sheet.locator('div', { hasText: 'Spaghetti' }).filter({ has: page.getByRole('button', { name: 'Entfernen' }) }).last();
  await row.getByRole('button', { name: 'Entfernen' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Rezept „Spaghetti“ löschen?');
  await dialog.getByRole('button').filter({ hasNotText: 'Abbrechen' }).last().click();
  await expect(dialog).toContainText('„Spaghetti“ ist danach aus deinem Kochbuch weg.');
  expect(await page.evaluate(async (m) => (await import(m)).recipeNames(), M)).toEqual(['Apfelkuchen', 'Spaghetti']);
  await dialog.getByRole('button', { name: /^Ja, / }).click();
  await expect.poll(() => page.evaluate(async (m) => (await import(m)).recipeNames(), M)).toEqual(['Apfelkuchen']);
});
