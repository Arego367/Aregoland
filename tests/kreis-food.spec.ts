import { test, expect, type Page } from '@playwright/test';

/**
 * The group area „Essen" (0.1.107) on the rendered surface:
 *   - someone else's offer: „Wer kocht? Noch offen" → „Ich koch's"; „Ich ess mit" ↔ „Bin dabei";
 *     no „Ändern"/„Löschen" for it; „Rezept ansehen" → „In mein Kochen übernehmen"
 *   - „Essen anbieten" from my Kochen; the empty choice says what is missing
 *   - a sent recipe („Rezept schicken"): its own card, „Übernehmen" in one tap, no cook/eat rows
 *   - Kochen › Teilen: four ways; „Rezept schicken" / „Zum Essen einladen" show
 *     „So sieht es die Gruppe" only once a group is chosen, and hand Kreis the right job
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
    await h.locator('div.rounded-xl', { hasText: 'Kartoffelsalat' }).getByRole('button', { name: 'Rezept ansehen' }).click();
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

  test('geschicktes Rezept: eigene Karte, Übernehmen', async ({ page }) => {
    await mount(page);
    const h = host(page);
    await expect(h.getByText('Rezept: Linsensuppe')).toBeVisible();
    await expect(h.getByText('Geschickt von')).toBeVisible();
    await expect(h.getByText('2 Zutaten')).toBeVisible();
    await expect(h.getByRole('button', { name: "Ich koch's" })).toHaveCount(1);
    await h.getByRole('button', { name: 'Übernehmen', exact: true }).click();
    await expect(h.getByRole('button', { name: 'Liegt in deinem Kochen' })).toBeDisabled();
    await expect.poll(() => page.evaluate(async (m) => (await import(m)).recipeNames(), MODUL)).toEqual(['Linsensuppe', 'Pfannkuchen']);
  });

  test('Kochen › Teilen: schicken und einladen mit Vorschau', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(async (m) => { const mod = await import(m); await mod.mountShare(); }, MODUL);
    const sheet = page.getByRole('dialog');
    for (const name of ['In einer Gruppe anbieten', 'Zeigen, was ich koche', 'Rezept schicken', 'Zum Essen einladen']) {
      await expect(sheet.getByRole('button', { name: new RegExp(name) })).toBeVisible();
    }
    await sheet.getByRole('button', { name: /Rezept schicken/ }).click();
    await expect(sheet.getByText('So sieht es die Gruppe')).toHaveCount(0);
    await expect(sheet.getByRole('button', { name: 'Rezept schicken' })).toBeDisabled();
    await sheet.getByRole('button', { name: 'Nachbarn' }).click();
    await expect(sheet.getByText('So sieht es die Gruppe')).toBeVisible();
    await expect(sheet.getByText('Rezept: Lasagne')).toBeVisible();
    await expect(sheet.getByText('4 Zutaten')).toBeVisible();
    await sheet.getByRole('button', { name: 'Zurück' }).click();
    await sheet.getByRole('button', { name: /Zum Essen einladen/ }).click();
    await sheet.getByRole('button', { name: 'Familie' }).click();
    await expect(sheet.getByText('Einladung zum Essen: Lasagne')).toBeVisible();
    await expect(sheet.getByText(/Wer bringt was:/)).toHaveCount(0);
    await sheet.getByRole('switch', { name: '„Wer bringt was“ anlegen' }).click();
    await expect(sheet.getByText('Wer bringt was: Hackfleisch (500 g), Nudelplatten, Tomaten …')).toBeVisible();
    await sheet.getByRole('button', { name: 'Einladen' }).click();
    const shared = await page.evaluate(async (m) => (await import(m)).sharedNow(), MODUL) as { groupId: string; recipeId: string; action: string; invite?: { bring: boolean; time: string } }[];
    expect(shared).toHaveLength(1);
    expect(shared[0].groupId).toBe('g-fam');
    expect(shared[0].action).toBe('invite');
    expect(shared[0].invite?.bring).toBe(true);
    expect(shared[0].invite?.time).toMatch(/^\d{2}:00$/);
  });
});
