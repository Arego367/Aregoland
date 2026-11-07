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
  // 4393 (0.1.68 „It says what did not arrive and to whom"): what and whom.
  await expect(row.locator('[data-sending-lines]')).toHaveText('Umfrage „Grillen?“ · an Anna');
  await row.getByRole('button', { name: /nicht mehr senden/i }).click();
  const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  await expect(dialog).toContainText('Das geht nicht mehr raus:');
  await expect(dialog.getByRole('listitem')).toHaveText(['Umfrage „Grillen?“ · an Anna']);
  await expect(dialog).toContainText('Bei dir bleibt alles stehen.');
  await dialog.getByRole('button', { name: 'Nicht mehr senden', exact: true }).click();
  await expect(row).toHaveCount(0);
  expect(await page.evaluate(() => window.__nmsLiegt())).toBe(0);
  expect(await page.evaluate(() => window.__nmsZustand())).toBeNull();
});

test('Ab vier Sachen: zwei stehen, „2 weitere zeigen“ klappt den Rest auf', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = (await import('/tests/kreis-nicht-mehr-senden.mount.ts')) as unknown as Record<string, (n?: number) => Promise<void>>;
    await m.mountKreisNichtZugestellt!(4);
  });
  const row = page.locator(HOST).locator('[data-sending-state="not-delivered"]');
  const lines = row.locator('[data-sending-lines] li');
  await expect(lines).toHaveCount(2);
  const more = row.getByRole('button', { name: '2 weitere zeigen' });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.click();
  await expect(lines).toHaveCount(4);
  await expect(lines.nth(3)).toHaveText(/ · an Anna$/);
  await row.getByRole('button', { name: 'Weniger zeigen' }).click();
  await expect(lines).toHaveCount(2);
  // The confirmation always lists all four.
  await row.getByRole('button', { name: /nicht mehr senden/i }).click();
  await expect(page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('listitem')).toHaveCount(4);
});
