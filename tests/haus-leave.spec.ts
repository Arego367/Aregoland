import { test, expect, type Page } from '@playwright/test';

/**
 * 3386 b — „Haus verlassen" at the bottom of Einstellungen → Haus → [Haus] (own page since 4950f).
 *
 *   1. A guest: the button opens the two-stage delete confirmation (0.1.8);
 *      cancelling on stage 2 changes nothing. Confirmed: the signed leave
 *      request is parked for the founder and the admin, and the house is gone
 *      from this device at once (list and store) — the founder is not
 *      reachable in this rig, which is the offline case.
 *   2. The founder: no button, the sentence why and the way to the transfer.
 *
 * Runs against the dev server of THIS work folder (playwright.config.ts).
 */

const HOST = '#haus-leave-host';
const NAME = 'Sonnenweg';

async function mount(page: Page, founder: boolean): Promise<string> {
  await page.goto('/');
  const { myId } = await page.evaluate(async (f) => {
    const m = await import('/tests/haus-leave.mount.ts');
    return m.mountHausLeave({ founder: f });
  }, founder);
  // 4950f: the house is a row in „Häuser"; tapping it opens its own page.
  await page.locator(HOST).getByRole('button', { name: NAME }).click();
  await expect(page.locator(`${HOST} h1`, { hasText: NAME })).toBeVisible();
  return myId;
}

const stored = (page: Page, key: string) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), key);

test('a guest leaves: two stages, then the house is gone here and the request waits', async ({ page }) => {
  const myId = await mount(page, false);
  const leave = page.locator(HOST).getByRole('button', { name: 'Haus verlassen' });
  await expect(leave).toBeVisible();

  // Stage 2 offers the way back.
  await leave.click();
  const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog')).first();
  await expect(dialog).toContainText(`„${NAME}“ verlassen?`);
  await dialog.getByRole('button', { name: 'Haus verlassen' }).click();
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  expect((await stored(page, 'aregoland_spaces')).length).toBe(1);
  expect(await stored(page, 'aregoland_space_leave_pending')).toBeNull();

  await leave.click();
  await dialog.getByRole('button', { name: 'Haus verlassen' }).click();
  await dialog.getByRole('button', { name: 'Ja, Haus verlassen' }).click();

  await expect(page.locator(HOST)).toContainText('Du bist noch in keinem Haus Mitglied.');
  expect(await stored(page, 'aregoland_spaces')).toEqual([]);
  const pending = await stored(page, 'aregoland_space_leave_pending');
  expect(pending).toHaveLength(1);
  expect(pending[0].leave.member_id).toBe(myId);
  expect(pending[0].targets).toEqual(expect.arrayContaining(['founder-3386-aaaaaaaaaa', 'admin-3386-bbbbbbbbbbbb']));
});

test('the founder sees why instead of the button', async ({ page }) => {
  await mount(page, true);
  await expect(page.locator(HOST)).toContainText('Als Gründer kannst du das Haus nicht verlassen.');
  await expect(page.locator(HOST)).toContainText('Gründer-Übertragung beantragen');
  await expect(page.locator(HOST).getByRole('button', { name: 'Haus verlassen' })).toHaveCount(0);
});
