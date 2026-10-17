import { test, expect, type Page } from '@playwright/test';

/**
 * The shopping list under „Listen" (ShoppingListBlock.tsx, 3300b; 3372f test
 * gap): the head counts open and all entries (bought ones are not open,
 * removed ones not there), entries group by store with „Egal wo" for none,
 * the empty list says what to do, and „Eintrag" adds one into the store.
 *
 * Runs against the dev server of THIS work folder (playwright.config.ts).
 */

const HOST = '#shopping-block-host';
const now = new Date().toISOString();
const item = (id: string, name: string, extra: Record<string, unknown> = {}) =>
  ({ id, key: name.toLowerCase(), name, origin: 'manual', createdAt: now, updatedAt: now, ...extra });

async function mount(page: Page, items: unknown[]): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (list) => {
    let m: typeof import('./shopping-list-block.mount');
    try {
      m = await import('/tests/shopping-list-block.mount.ts');
    } catch (e) {
      throw new Error(`Mount helper not loadable — does the dev server serve this work folder? ${String(e)}`);
    }
    await m.mountShoppingBlock(list);
  }, items);
  await expect(page.locator(HOST)).toContainText('Einkaufsliste');
}

test('counts, store groups and removed entries', async ({ page }) => {
  await mount(page, [
    item('1', 'Milch', { store: 'Rewe' }),
    item('2', 'Brot', { store: 'Rewe', boughtBy: [{ deviceId: 'AC-SH-OP-00-01', bought: true, at: now }] }),
    item('3', 'Nägel'),
    item('4', 'Alt', { removed: true }),
  ]);
  const host = page.locator(HOST);
  await expect(host).toContainText('2 offen · 3 insgesamt');
  await expect(host).toContainText('Rewe');
  await expect(host).toContainText('Egal wo');
  await expect(host).not.toContainText('Alt');
  const text = await host.innerText();
  expect(text.indexOf('Milch')).toBeGreaterThan(text.indexOf('Rewe'));
  expect(text.indexOf('Nägel')).toBeGreaterThan(text.indexOf('Egal wo'));
});

test('an empty list says what to do', async ({ page }) => {
  await mount(page, []);
  await expect(page.locator(HOST)).toContainText('Deine Einkaufsliste ist leer.');
  await expect(page.locator(HOST)).toContainText('0 offen · 0 insgesamt');
});

test('„Eintrag" adds an entry into the store and the head counts it', async ({ page }) => {
  await mount(page, []);
  await page.locator(HOST).getByRole('button', { name: 'Eintrag' }).click();
  await page.locator(HOST).getByLabel('Was fehlt? (z. B. Klopapier)').fill('Klopapier');
  await page.locator(HOST).getByLabel('Laden (optional)').fill('dm');
  await page.locator(HOST).getByRole('button', { name: /hinzufügen|Hinzufügen/ }).click();
  await expect(page.locator(HOST)).toContainText('1 offen · 1 insgesamt');
  await expect(page.locator(HOST)).toContainText('dm');
  const stored = await page.evaluate(async () => (await import('/tests/shopping-list-block.mount.ts')).storedNames());
  expect(stored).toEqual([{ name: 'Klopapier', store: 'dm', removed: false }]);
});
