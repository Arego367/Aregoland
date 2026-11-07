/**
 * 4393: „Nicht mehr senden" at the row above the group list (0.1.68, 4219) —
 * pressed and confirmed, the row goes and does not come back.
 *
 * Läuft als:  npx playwright test tests/kreis-nicht-mehr-senden.spec.ts
 */
import { test, expect } from '@playwright/test';

const HOST = '#nicht-mehr-senden-host';

test('Nicht mehr senden: die Zeile „Nicht zugestellt" geht weg', async ({ page }) => {
  page.on('console', (m) => { if (m.type() === 'error') console.log('[page]', m.text()); });
  await page.goto('/');
  await page.evaluate(async () => {
    const m = (await import('/tests/kreis-nicht-mehr-senden.mount.ts')) as unknown as Record<string, () => Promise<void>>;
    await m.mountKreisNichtZugestellt!();
  });
  const row = page.locator(HOST).locator('[data-sending-state="not-delivered"]');
  await expect(row).toBeVisible();
  await expect(row).toContainText('Nicht zugestellt');
  await row.getByRole('button', { name: /nicht mehr senden/i }).click();
  await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: 'Nicht mehr senden', exact: true }).click();
  await expect(row).toHaveCount(0);
  expect(await page.evaluate(() => window.__nmsLiegt())).toBe(0);
  expect(await page.evaluate(() => window.__nmsZustand())).toBeNull();
});
