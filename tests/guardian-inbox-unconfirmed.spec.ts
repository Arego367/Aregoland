import { test, expect, type Page } from '@playwright/test';

/**
 * Guardian inbox on a device that is not confirmed (2822y; 3385d test gap).
 * „Annehmen“ is a guardian release; the server takes it only from a confirmed
 * device (`device_not_verified`). Before 2822y it failed with a sentence that
 * read like a delivery error. Now the button is locked, the reason stands
 * below it and the button names it (aria-describedby); „Ablehnen“ stays open.
 *
 * Real FamilyTab through guardian-inbox-unconfirmed.mount.ts; runs against the
 * dev server of THIS work folder.
 */

const HOST = '#verwalter-inbox-host';
const HINT = 'Erst nach Geräte-Bestätigung möglich — den Knopf dafür findest du oben in diesem Bereich.';

async function mount(page: Page, trusted: boolean): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (tr) => {
    const m = await import('/tests/guardian-inbox-unconfirmed.mount.ts');
    await m.mountInboxTrust(tr);
  }, trusted);
  await page.waitForSelector(`${HOST} :text("Rita Wilkat")`, { state: 'visible' });
}

test('unconfirmed device: „Annehmen“ is locked and names the reason; „Ablehnen“ stays', async ({ page }) => {
  await mount(page, false);
  const accept = page.locator(HOST).getByRole('button', { name: 'Annehmen' });
  await expect(accept).toBeDisabled();
  await expect(accept).toHaveAccessibleDescription(HINT);
  await expect(page.locator(HOST).getByRole('button', { name: 'Ablehnen' })).toBeEnabled();
});

test('confirmed device: „Annehmen“ is open, no reason', async ({ page }) => {
  await mount(page, true);
  await expect(page.locator(HOST).getByRole('button', { name: 'Annehmen' })).toBeEnabled();
  await expect(page.locator(HOST)).not.toContainText(HINT);
});
