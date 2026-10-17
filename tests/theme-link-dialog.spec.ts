import { test, expect, type Page } from '@playwright/test';

/**
 * A shared look opened from a link (ThemeLinkDialog.tsx, 405f; link address
 * since 3337a app.aregoland.eu; 3372l test gap): the link carries the look and
 * reads back whole, „Verwerfen" changes nothing, „Übernehmen" stores exactly
 * the shared look and says so.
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

test('the link is the app address and reads back as the shared look', async ({ page }) => {
  await load(page);
  const url = await page.evaluate(async (m) => (await import(m)).mountThemeLink(), M);
  expect(url).toMatch(/^https:\/\/app\.aregoland\.eu\/\?theme=AT1\d{10}$/);
  await expect(page.getByRole('alertdialog')).toContainText('Vorschau');
});

test('Verwerfen leaves the own look alone', async ({ page }) => {
  await load(page);
  await page.evaluate(async (m) => (await import(m)).mountThemeLink(), M);
  await page.getByRole('button', { name: 'Verwerfen' }).click();
  await expect.poll(() => page.evaluate(() => window.__closed)).toBe(1);
  const t = await page.evaluate(async (m) => (await import(m)).themeNow(), M);
  expect(t.stored.accent).toBe('blue');
  expect(t.stored.mode).not.toBe('dark');
});

test('Übernehmen stores exactly the shared look', async ({ page }) => {
  await load(page);
  await page.evaluate(async (m) => (await import(m)).mountThemeLink(), M);
  await page.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('Übernommen');
  const t = await page.evaluate(async (m) => (await import(m)).themeNow(), M);
  expect(t.stored).toEqual(t.shared);
});
