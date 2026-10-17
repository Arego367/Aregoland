import { test, expect, type Page } from '@playwright/test';

/**
 * The calendar priorities list (Settings → Alltag, 3206a; 3372g test gap).
 *
 * Measured: the rows follow the stored order with unknown keys at the end, a
 * space that is both layer and subscription is one row, an empty store is
 * seeded with what the list shows, and a keyboard move stores the new order
 * while a stored key without a row (a house the guardian hid) keeps its place.
 *
 * Runs against the dev server of THIS work folder (playwright.config.ts).
 */

const HOST = '#prio-host';

async function mount(page: Page, stored: string[] | null): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (s) => {
    let m: typeof import('./calendar-priorities-list.mount');
    try {
      m = await import('/tests/calendar-priorities-list.mount.ts');
    } catch (e) {
      throw new Error(`Mount helper not loadable — does the dev server serve this work folder? ${String(e)}`);
    }
    await m.mountPriorities(s);
  }, stored);
  await page.waitForSelector(`${HOST} :text("Chor")`, { state: 'visible' });
}

/** The row labels top to bottom. */
async function labels(page: Page): Promise<string[]> {
  return page.locator(`${HOST} span.truncate`).allInnerTexts();
}

async function stored(page: Page): Promise<string[]> {
  return page.evaluate(async () => (await import('/tests/calendar-priorities-list.mount.ts')).storedOrder());
}

test('rows follow the stored order, unknown keys last, a layer+subscription is one row', async ({ page }) => {
  await mount(page, ['sub:B', 'personal', 'sub:hidden']);
  const l = await labels(page);
  expect(l).toHaveLength(4);
  expect(l[0]).toBe('Verein');
  expect(l[2]).toBe('Schule');
  expect(l[3]).toBe('Chor');
  await expect(page.locator(HOST)).not.toContainText('Verein (Abo)');
});

test('an empty store is seeded with the shown order', async ({ page }) => {
  await mount(page, null);
  await expect.poll(() => stored(page)).toEqual(['personal', 'sub:A', 'sub:B', 'sub:C']);
});

test('a keyboard move stores the new order and keeps a hidden key', async ({ page }) => {
  await mount(page, ['sub:B', 'personal', 'sub:hidden']);
  const grip = page.locator(`${HOST} button[aria-label]`).first();
  await grip.focus();
  await page.keyboard.press(' ');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press(' ');
  await expect.poll(() => stored(page)).toEqual(['personal', 'sub:B', 'sub:A', 'sub:C', 'sub:hidden']);
  expect((await labels(page))[1]).toBe('Verein');
});
