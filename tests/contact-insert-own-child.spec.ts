import { test, expect, type Page } from '@playwright/test';

/**
 * „Beim Kind einfügen“ never offers the open contact itself (2822u; 3385c test
 * gap). A guardian who opens one of their own children as a contact saw that
 * child in the list — inserting a child at itself does nothing.
 *
 * Real ContactDetailModal through contact-insert-at-child.mount.ts; runs
 * against the dev server of THIS work folder.
 */

async function mount(page: Page, contact: 'MIA' | 'BEA', children: Array<'MIA' | 'LEO'>): Promise<void> {
  await page.goto('/');
  await page.evaluate(async ([c, ch]) => {
    const m = await import('/tests/contact-insert-at-child.mount.ts');
    const ids = { MIA: m.MIA, LEO: m.LEO, BEA: m.BEA } as Record<string, string>;
    await m.mountInsert(ids[c as string], (ch as string[]).map((x) => ids[x]), true);
  }, [contact, children] as const);
}

test('a stranger can be inserted at both children', async ({ page }) => {
  await mount(page, 'BEA', ['MIA', 'LEO']);
  await page.getByRole('button', { name: 'Beim Kind einfügen' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByRole('button', { name: 'Prüf-Bea bei Mia einfügen' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Prüf-Bea bei Leo einfügen' })).toBeVisible();
});

test('my own child as contact is not offered at itself, the other child is', async ({ page }) => {
  await mount(page, 'MIA', ['MIA', 'LEO']);
  await page.getByRole('button', { name: 'Beim Kind einfügen' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByRole('button', { name: 'Mia bei Leo einfügen' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Mia bei Mia einfügen' })).toHaveCount(0);
});

test('with only that child managed there is no „Beim Kind einfügen“ at all', async ({ page }) => {
  await mount(page, 'MIA', ['MIA']);
  await expect(page.getByRole('dialog')).toContainText('Mia');
  await expect(page.getByRole('button', { name: 'Beim Kind einfügen' })).toHaveCount(0);
});
