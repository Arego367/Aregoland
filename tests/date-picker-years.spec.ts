import { test, expect, type Page } from '@playwright/test';

/**
 * The date picker's year view (DateTimePickers.tsx, 3300b; 3372l test gap):
 * the month title opens the years, a chosen year keeps the day where it can
 * (29 February → 28 February), a typed year 50 is the year 50 and not 1950
 * (the Date constructor's trap the change removed), a year outside 1–9999 is
 * refused, and PageDown from 31 January lands on the last day of February.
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

async function open(page: Page, value: string) {
  await load(page);
  await page.evaluate(async ([m, v]) => (await import(m)).mountDatePicker(v), [M, value] as const);
  await expect(page.getByRole('grid')).toBeVisible();
}
const focused = (page: Page) => page.locator('[role="grid"] button[tabindex="0"]').getAttribute('data-date');

test('a chosen year keeps the day, 29 February becomes 28', async ({ page }) => {
  await open(page, '2024-02-29');
  await page.getByRole('button', { name: /Jahr wählen$/ }).click();
  await page.getByRole('group', { name: 'Jahr wählen' }).getByRole('button', { name: '2025', exact: true }).click();
  await expect.poll(() => focused(page)).toBe('2025-02-28');
});

test('a typed year 50 is the year 50; 0 is refused', async ({ page }) => {
  await open(page, '2024-03-15');
  await page.getByRole('button', { name: /Jahr wählen$/ }).click();
  const year = page.getByLabel('Oder Jahr eingeben');
  await year.fill('0');
  await page.getByRole('button', { name: 'Los' }).click();
  await expect(page.getByRole('alert')).toContainText('Bitte ein Jahr von 1 bis 9999 eingeben.');
  await year.fill('50');
  await page.getByRole('button', { name: 'Los' }).click();
  await expect.poll(() => focused(page)).toBe('0050-03-15');
  await page.locator('[data-date="0050-03-16"]').click();
  expect(await page.evaluate(() => window.__picked)).toEqual(['0050-03-16']);
});

test('PageDown from 31 January lands on the last day of February', async ({ page }) => {
  await open(page, '2025-01-31');
  await page.locator('[data-date="2025-01-31"]').focus();
  await page.keyboard.press('PageDown');
  await expect.poll(() => focused(page)).toBe('2025-02-28');
});
