import { test, expect, type Page } from '@playwright/test';

/**
 * „Mahlzeiten teilen" (0.1.106) on the rendered surface:
 *   - the sheet: meals without a time stay out (and it says so), the preview
 *     „Vorschlag von <Name>" lists what goes, „Teilen" only once someone is
 *     picked, and it hands the outbox the group members' devices
 *   - the card in Alltag: „Vorschlag von Karin" with the meals; „Übernehmen"
 *     lays one block „Essen" per meal, every day, and the card goes
 */
const MODUL = '/tests/meal-share.mount.ts';
const host = (page: Page) => page.locator('#meal-share-host');

test.describe('Mahlzeiten teilen', () => {
  test('Blatt: Vorschau, Auswahl, Teilen', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(async (m) => { const mod = await import(m); await mod.mountSheet(); }, MODUL);
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByText('Mahlzeiten teilen')).toBeVisible();
    await expect(sheet.getByText('So sehen sie es')).toBeVisible();
    await expect(sheet.getByText('Vorschlag von Aras')).toBeVisible();
    await expect(sheet.getByText('07:00–07:30')).toBeVisible();
    await expect(sheet.getByText('18:30–19:15')).toBeVisible();
    await expect(sheet.getByText('1 Mahlzeit ohne Zeit geht nicht mit.')).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Teilen' })).toBeDisabled();
    await sheet.getByRole('checkbox', { name: 'Familie' }).click();
    await sheet.getByRole('button', { name: 'Teilen' }).click();
    await expect(page.getByText('Deine Mahlzeiten gehen an 1 Person.').first()).toBeAttached();
    const sent = await page.evaluate(async (m) => (await import(m)).sentNow(), MODUL) as { suggestion: { meals: { name: string }[] }; recipientDeviceIds: string[] }[];
    expect(sent).toHaveLength(1);
    expect(sent[0].recipientDeviceIds).toContain('lena-device');
    expect(sent[0].suggestion.meals.map((x) => x.name)).toEqual(['Frühstück', 'Abendessen']);
  });

  test('Karte in Alltag: Übernehmen legt die Blöcke', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(async (m) => { const mod = await import(m); await mod.mountCard(); }, MODUL);
    const h = host(page);
    await expect(h.getByText('Vorschlag von Karin')).toBeVisible();
    await expect(h.getByText('Mahlzeiten als Zeitblöcke, jeden Tag: Mittagessen 12:00–13:00 · Abendessen 18:00–19:00')).toBeVisible();
    await h.getByRole('button', { name: 'Übernehmen' }).click();
    await expect(h.getByText('Vorschlag von Karin')).toHaveCount(0);
    await expect.poll(() => page.evaluate(async (m) => (await import(m)).blocksNow(), MODUL)).toEqual([
      'Abendessen 18:00-19:00 meal 7',
      'Mittagessen 12:00-13:00 meal 7',
    ]);
  });
});
