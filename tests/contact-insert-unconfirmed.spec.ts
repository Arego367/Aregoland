import { test, expect, type Page } from '@playwright/test';

/**
 * „Beim Kind einfügen“ on a device that is not confirmed (2822y; 3385d test
 * gap). Inserting is a guardian release; the server takes it only from a
 * confirmed device (`device_not_verified`). The child's button is locked and
 * the reason stands below it — instead of failing like a delivery error.
 *
 * Real ContactDetailModal through contact-insert-at-child.mount.ts; runs
 * against the dev server of THIS work folder.
 */

const HINT = 'Erst nach Geräte-Bestätigung möglich — den Knopf dafür findest du unter Kreis → Kinder → Familie & Kinder.';

async function open(page: Page, trusted: boolean) {
  await page.goto('/');
  await page.evaluate(async (tr) => {
    const m = await import('/tests/contact-insert-at-child.mount.ts');
    await m.mountInsert(m.BEA, [m.MIA], tr);
  }, trusted);
  await page.getByRole('button', { name: 'Beim Kind einfügen' }).click();
  return page.getByRole('alertdialog');
}

test('unconfirmed device: the child button is locked and the reason stands there', async ({ page }) => {
  const dialog = await open(page, false);
  await expect(dialog.getByRole('button', { name: 'Prüf-Bea bei Mia einfügen' })).toBeDisabled();
  await expect(dialog).toContainText(HINT);
});

test('confirmed device: the child button is open, no reason', async ({ page }) => {
  const dialog = await open(page, true);
  await expect(dialog.getByRole('button', { name: 'Prüf-Bea bei Mia einfügen' })).toBeEnabled();
  await expect(dialog).not.toContainText(HINT);
});
