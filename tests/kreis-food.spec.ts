import { test, expect, type Page } from '@playwright/test';

/**
 * The group area „Essen" (0.1.107) on the rendered surface:
 *   - someone else's offer: „Wer kocht? Noch offen" → „Ich koch's"; „Ich ess mit" ↔ „Bin dabei";
 *     no „Ändern"/„Löschen" for it; „Rezept ansehen" → „In mein Kochen übernehmen"
 *   - „Essen anbieten" from my Kochen; the empty choice says what is missing
 */
const MODUL = '/tests/kreis-food.mount.ts';
async function mount(page: Page) {
  await page.goto('/');
  await page.evaluate(async (m) => { const mod = await import(m); await mod.mountFood(); }, MODUL);
}
const host = (page: Page) => page.locator('#food-host');

test.describe('Kreis Essen', () => {
  test('fremdes Angebot: kochen, mitessen, Rezept übernehmen', async ({ page }) => {
    await mount(page);
    const h = host(page);
    await expect(h.getByText('Angeboten von')).toBeVisible();
    await expect(h.getByRole('button', { name: 'Ändern' })).toHaveCount(0);
    await expect(h.getByText('Wer kocht? Noch offen')).toBeVisible();
    await h.getByRole('button', { name: "Ich koch's" }).click();
    await expect(h.getByText('Kocht:')).toBeVisible();
    await h.getByRole('button', { name: 'Ich ess mit' }).click();
    await expect(h.getByRole('button', { name: 'Bin dabei' })).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => page.evaluate(async (m) => (await import(m)).offersNow(), MODUL)).toEqual([{ title: 'Kartoffelsalat', cook: 'me-device', eaters: ['me-device'], recipe: true }]);
    await h.getByRole('button', { name: 'Rezept ansehen' }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByText('Mischen.')).toBeVisible();
    await sheet.getByRole('button', { name: 'In mein Kochen übernehmen' }).click();
    await expect(sheet.getByRole('button', { name: 'Liegt in deinem Kochen' })).toBeDisabled();
    await expect.poll(() => page.evaluate(async (m) => (await import(m)).recipeNames(), MODUL)).toEqual(['Kartoffelsalat', 'Pfannkuchen']);
  });

  test('Essen anbieten aus meinem Kochen', async ({ page }) => {
    await mount(page);
    const h = host(page);
    await h.getByRole('button', { name: 'Essen anbieten' }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByRole('radio', { name: 'Aus meinem Kochen' })).toHaveAttribute('aria-checked', 'true');
    await sheet.getByRole('radio', { name: 'Ohne Rezept' }).click();
    await sheet.getByRole('button', { name: 'Anbieten' }).click();
    await expect(sheet.getByText('Wähle ein Rezept oder schreib, was es gibt.')).toBeVisible();
    await sheet.getByRole('radio', { name: 'Aus meinem Kochen' }).click();
    await sheet.getByRole('button', { name: 'Anbieten' }).click();
    await expect(h.getByText('Von dir angeboten')).toBeVisible();
    await expect.poll(() => page.evaluate(async (m) => (await import(m)).offersNow(), MODUL)).toContainEqual({ title: 'Pfannkuchen', cook: 'me-device', eaters: [], recipe: true });
    await expect(h.getByRole('button', { name: 'Ändern' })).toHaveCount(1);
  });
});
