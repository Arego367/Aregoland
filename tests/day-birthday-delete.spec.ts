import { test, expect, type Page } from '@playwright/test';

/**
 * Settings → Alltag → Geburtstage: deleting an own birthday (3200g, P47;
 * 3385e test gap). The question says „Löschen“ (0.1.8, stage 2 „Ja, löschen“),
 * not the shared `common.delete` „Entfernen“ — and the entry is gone after.
 *
 * Mounts the real sections through day-settings-sections.mount.ts and reads
 * back through the real store. Runs against the dev server of THIS work folder.
 */

async function mount(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/day-settings-sections.mount.ts');
    await m.mountDaySettings(false);
  });
  await expect(page.locator('#birthdays')).toBeVisible();
}

const own = (page: Page) =>
  page.evaluate(async () => (await import('/tests/day-settings-sections.mount.ts')).stored().own) as Promise<unknown[]>;

test('deleting an own birthday asks with „Löschen“ and removes it', async ({ page }) => {
  await mount(page);
  const bd = page.locator('#birthdays');
  await bd.getByRole('button', { name: 'Geburtstag eintragen' }).click();
  await bd.getByLabel('Name').fill('Opa Heinz');
  await bd.getByLabel('Datum').fill('03.04.1950');
  await bd.getByRole('button', { name: 'Eintragen' }).click();
  await expect.poll(async () => (await own(page)).length).toBe(1);

  await bd.getByRole('button', { name: 'Opa Heinz entfernen' }).click();
  const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  await expect(dialog).toContainText('Geburtstag von „Opa Heinz“ löschen?');
  await expect(dialog.getByRole('button', { name: 'Entfernen', exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Löschen', exact: true }).click();
  await dialog.getByRole('button', { name: 'Ja, löschen', exact: true }).click();
  await expect.poll(async () => own(page)).toEqual([]);
});
