import { test, expect, type Page } from '@playwright/test';

/**
 * A space its founder closed keeps its row until the close is over there
 * (0 App Module.md 0.1.90, cover sheet 2096).
 *
 * What is held here, on the rendered row and sheet:
 *   1. The row: circle with initials, name, lock + „Haus geschlossen", Uhr +
 *      „Schließung in Zustellung". No digit anywhere: the count of members still
 *      open is a statement about other people (P9) and never shown.
 *   2. The sheet on a software account: „Aus meiner Liste entfernen" with the
 *      sentence that removing stops nothing, and no „Abräumen".
 *   3. The sheet on a touch account with the teardown owed: the sentence, the
 *      „Abräumen" button that is the only way to the platform dialog, the same
 *      sentence on the row, and NO remove (it would hide the only place to tap).
 *   4. A close without a kept name: `?` in the circle and a word instead of a name.
 */

const MODUL = '/tests/closing-space-row.mount.ts';

async function mount(page: Page, touch: boolean, name: string | null) {
  await page.evaluate(async ({ modul, t, n }) => {
    const m = await import(modul);
    await m.mountClosingRow({ touch: t, name: n });
  }, { modul: MODUL, t: touch, n: name });
}

const counter = (page: Page, key: '__closingHide' | '__closingTeardown') =>
  page.evaluate((k) => (window as unknown as Record<string, number>)[k] ?? 0, key);

test.use({ viewport: { width: 390, height: 844 } });

test('row: closed, in delivery, no count', async ({ page }) => {
  await page.goto('/');
  await mount(page, false, 'Familie Berg');
  const row = page.locator('#closing-row-host button').first();
  await expect(row).toContainText('Familie Berg');
  await expect(row).toContainText('Haus geschlossen');
  await expect(row).toContainText('Schließung in Zustellung');
  await expect(row).toContainText('FB');
  expect(await row.innerText(), 'no count, no number of members').not.toMatch(/\d/);
  // Every sign on the row is hidden from assistive tech; the words carry it (R5).
  const svgs = row.locator('svg');
  for (let i = 0; i < await svgs.count(); i++) {
    await expect(svgs.nth(i)).toHaveAttribute('aria-hidden', 'true');
  }
  await expect(row).not.toContainText('Auf dem Server steht dein Haus noch');
});

test('sheet on a software account: remove, and it stops nothing', async ({ page }) => {
  await page.goto('/');
  await mount(page, false, 'Familie Berg');
  await page.locator('#closing-row-host button').first().click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Familie Berg');
  await expect(dialog).toContainText('Schließung in Zustellung');
  await expect(dialog).toContainText('Die Schließung wird trotzdem weiter zugestellt.');
  await expect(dialog.getByRole('button', { name: 'Abräumen' })).toHaveCount(0);
  expect(await dialog.innerText()).not.toMatch(/\d/);
  await dialog.getByRole('button', { name: 'Aus meiner Liste entfernen' }).click();
  expect(await counter(page, '__closingHide')).toBe(1);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
});

test('sheet on a touch account with the teardown owed: only „Abräumen"', async ({ page }) => {
  await page.goto('/');
  await mount(page, true, 'Familie Berg');
  const row = page.locator('#closing-row-host button').first();
  await expect(row).toContainText('Auf dem Server steht dein Haus noch. Zum Abräumen musst du einmal bestätigen.');
  await row.click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Auf dem Server steht dein Haus noch. Zum Abräumen musst du einmal bestätigen.');
  await expect(dialog.getByRole('button', { name: 'Aus meiner Liste entfernen' })).toHaveCount(0);
  expect(await counter(page, '__closingTeardown')).toBe(0);
  await dialog.getByRole('button', { name: 'Abräumen' }).click();
  await expect.poll(() => counter(page, '__closingTeardown')).toBe(1);
});

test('a close without a kept name', async ({ page }) => {
  await page.goto('/');
  await mount(page, false, null);
  const row = page.locator('#closing-row-host button').first();
  await expect(row).toContainText('Name nicht mehr bekannt');
  await expect(row).toContainText('?');
});
