import { test, expect, type Page } from '@playwright/test';

/**
 * 4873 (card 0.1.120): the column frame, measured on the real Einstellungen.
 * Two columns from 800 px, the opened row marked, the profile picture only in
 * the right head, „Spalte ausblenden" only in the left one, the grip keeps both
 * at 400 px or more and remembers, a hidden column is a 44 px strip, and below
 * 800 px one page as on the phone. Plus the page width rule (0.1.50): on a
 * wide window the 512 px content frame falls away.
 */

const HOST = '#column-frame-host';

async function mount(page: Page, clearMemory: boolean): Promise<void> {
  if (page.url() === 'about:blank') await page.goto('/');
  await page.evaluate(async (c) => {
    const m = await import('/tests/column-frame.mount.ts');
    await m.mountColumnFrame({ clearMemory: c });
  }, clearMemory);
  await page.waitForSelector(`${HOST} [data-column-frame="settings"]`);
}

const columns = (page: Page) => page.locator(`${HOST} [data-column-frame="settings"] > [data-column]`);
const widthOf = (page: Page, id: string) =>
  page.locator(`${HOST} [data-column="${id}"]`).evaluate((el) => el.getBoundingClientRect().width);

test('two columns on a wide window, drag, hide, remember', async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 800 });
  await mount(page, true);
  await expect(columns(page)).toHaveCount(1);
  // One column alone fills the window: the list's 512 px frame is gone.
  const listWidth = await page.locator(`${HOST} .space-y-4.mx-auto`).first().evaluate((el) => el.getBoundingClientRect().width);
  expect(listWidth).toBeGreaterThan(1200);

  await page.getByRole('button', { name: 'Erscheinungsbild' }).click();
  await expect(columns(page)).toHaveCount(2);
  await expect(page.locator(`${HOST} [aria-current="true"]`)).toHaveText(/Erscheinungsbild/);
  await expect(page.locator(`${HOST} [data-app-menu="header"]`)).toHaveCount(1);
  await expect(page.locator(`${HOST} [data-column="page"] [data-app-menu="header"]`)).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Spalte ausblenden' })).toHaveCount(1);
  await expect(page.locator(`${HOST} [data-column="list"] [data-column-hide]`)).toHaveCount(1);
  expect(Math.abs((await widthOf(page, 'list')) - (await widthOf(page, 'page')))).toBeLessThan(2);
  if (process.env.COLUMN_SHOT) await page.screenshot({ path: process.env.COLUMN_SHOT });

  const grip = page.getByRole('separator', { name: 'Spaltenbreite' });
  await grip.focus();
  for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowRight');
  expect(await widthOf(page, 'page')).toBeGreaterThanOrEqual(399.5);
  expect(await widthOf(page, 'list')).toBeGreaterThan(850);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_column_frame') ?? '{}'));
  expect(stored.settings.fr.list).toBeGreaterThan(stored.settings.fr.page);

  // Remembered: a fresh mount stands the same.
  await mount(page, false);
  await page.getByRole('button', { name: 'Erscheinungsbild' }).click();
  expect(await widthOf(page, 'list')).toBeGreaterThan(850);
  await page.getByRole('separator', { name: 'Spaltenbreite' }).press('Enter');
  expect(Math.abs((await widthOf(page, 'list')) - (await widthOf(page, 'page')))).toBeLessThan(2);

  await page.getByRole('button', { name: 'Spalte ausblenden' }).click();
  const strip = page.getByRole('button', { name: 'Spalte einblenden' });
  await expect(strip).toHaveText('Einstellungen');
  expect(await widthOf(page, 'list')).toBeLessThan(45);
  await expect(page.getByRole('separator')).toHaveCount(0);
  await mount(page, false);
  await page.getByRole('button', { name: 'Erscheinungsbild' }).click();
  await expect(page.getByRole('button', { name: 'Spalte einblenden' })).toBeVisible();
  await page.getByRole('button', { name: 'Spalte einblenden' }).click();
  await expect(page.getByRole('button', { name: 'Spalte ausblenden' })).toHaveCount(1);

  // Below 800 px: one page, as on the phone; no frame controls at all.
  await page.setViewportSize({ width: 700, height: 800 });
  await expect(columns(page)).toHaveCount(1);
  await expect(page.locator(`${HOST} [data-column="page"]`)).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Spalte ausblenden' })).toHaveCount(0);
  await expect(page.locator(`${HOST} [data-app-menu="header"]`)).toHaveCount(1);
  await page.getByRole('button', { name: 'Zurück', exact: true }).click();
  await expect(page.locator(`${HOST} [data-column="list"]`)).toHaveCount(1);
});
