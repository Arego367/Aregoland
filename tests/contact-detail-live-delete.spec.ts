import { test, expect, type Page } from '@playwright/test';

/**
 * 2958jc — an OPEN contact detail follows the contact's profile deletion.
 *
 * Tester (07.10.2026, desktop 1280): B deleted its profile data while A had
 * B's detail open. The list beside it switched to „AL-102QQ" at once, but the
 * „vom Kontakt" card kept „Prüf-Bea" until the detail was reopened — it fell
 * back to the name snapshot the detail was opened with.
 *
 * Checked:
 *   1. after the deletion the card shows the AL-ID, live, no reopening;
 *   2. my own local nickname still wins over the AL-ID (name cascade);
 *   3. a deletion by ANOTHER contact leaves this card alone.
 *
 * Counter-check: drop `snapshotGone` from `rawSharedName` in
 * ContactDetailModal.tsx → 1 goes red.
 */

async function mount(page: Page, nickname?: string): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (n) => {
    const m = await import('/tests/contact-detail-live-delete.mount.ts');
    await m.mountDetail(n ?? undefined);
  }, nickname ?? null);
}

const card = (page: Page) => page.getByRole('region', { name: 'Was dieser Kontakt teilt' });

async function deleteProfile(page: Page, which: 'bea' | 'other'): Promise<void> {
  await page.evaluate(async (w) => {
    const m = await import('/tests/contact-detail-live-delete.mount.ts');
    m.deleteProfile(w === 'bea' ? m.BEA : m.OTHER);
  }, which);
}

test('open detail drops the deleted name live', async ({ page }) => {
  await mount(page);
  await expect(card(page).getByRole('heading')).toHaveText('Prüf-Bea');
  await deleteProfile(page, 'bea');
  await expect(card(page).getByRole('heading')).toHaveText('AL-102QQ');
  await expect(card(page)).not.toContainText('Prüf-Bea');
});

test('own nickname still wins after the deletion', async ({ page }) => {
  await mount(page, 'Bea');
  await deleteProfile(page, 'bea');
  await expect(card(page).getByRole('heading')).toHaveText('Bea');
});

test("another contact's deletion leaves the card alone", async ({ page }) => {
  await mount(page);
  await deleteProfile(page, 'other');
  await page.waitForTimeout(200);
  await expect(card(page).getByRole('heading')).toHaveText('Prüf-Bea');
});
