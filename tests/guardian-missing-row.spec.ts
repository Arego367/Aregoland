import { test, expect, type Page } from '@playwright/test';

/**
 * „Meine Verwalter" on a child device (3212e, `0 App Module.md` 0.1.91).
 *
 * The names come from the server; which guardians this device really holds
 * comes from the identity. A guardian the server lists but this device holds no
 * anchor for (dropped) must not be labelled plain „Verwalter" — the row says it
 * is missing here, as the Kreis card does. When the dropped guardian is scanned
 * again, the drop note event makes the row read the device state anew.
 *
 * Runs against the dev server of THIS work folder (playwright.config.ts).
 */

async function mount(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    let m: typeof import('./guardian-missing-row.mount');
    try {
      m = await import('/tests/guardian-missing-row.mount.ts');
    } catch (e) {
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    await m.mountGuardianRows();
  });
}

function rowOf(page: Page, name: string) {
  return page.locator('#guardian-missing-row-host div.p-4').filter({ has: page.getByText(name, { exact: true }) });
}

test('A guardian held on this device reads „Verwalter", a dropped one says it is missing here', async ({ page }) => {
  await mount(page);
  await expect(page.getByText('Meine Verwalter')).toBeVisible();
  await expect(rowOf(page, 'Mama')).toContainText('Verwalter');
  await expect(rowOf(page, 'Mama')).not.toContainText('fehlt auf diesem Gerät');
  await expect(rowOf(page, 'Papa')).toContainText('Verwalter · fehlt auf diesem Gerät');
});

test('Scanning the dropped guardian again turns its row back to „Verwalter" without a reload', async ({ page }) => {
  await mount(page);
  await expect(rowOf(page, 'Papa')).toContainText('fehlt auf diesem Gerät');
  await page.evaluate(async () => {
    const m = await import('/tests/guardian-missing-row.mount.ts');
    m.holdMissingGuardian();
  });
  await expect(rowOf(page, 'Papa')).not.toContainText('fehlt auf diesem Gerät');
  await expect(rowOf(page, 'Papa')).toContainText('Verwalter');
});
