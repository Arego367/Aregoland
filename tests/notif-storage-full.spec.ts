import { test, expect } from '@playwright/test';

/**
 * P100 (card 0.134.4, 3722; 4928ad): with a full store a notification setting
 * still takes effect and the page says it is not stored; once there is room
 * again, the next change makes the card go — in the same session, without a
 * reload. Measured on the real notifications page with the browser's real
 * quota (Chromium refuses at ~5 MB).
 */
test('notifications: the full-store card stands while full and goes with the next change', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 500, height: 2400 });
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.evaluate(async () => (await import('/tests/notif-storage-full.mount.ts')).mountNotif());
  const host = page.locator('#notif-storage-host');
  const card = host.getByText('Deine Benachrichtigungs-Einstellungen werden gerade nicht gespeichert');
  const toggle = (name: string) => host.getByRole('switch', { name }).click();
  await toggle('Namen des Anrufers zeigen');
  await page.getByRole('button', { name: 'Einschalten' }).first().click();
  await expect(card).toHaveCount(0);

  const filled = await page.evaluate(() => {
    let n = 0;
    for (let size = 1 << 20; size >= 1; size = Math.floor(size / 2)) {
      for (;;) {
        try { localStorage.setItem(`aregoland_pruef_fill${n}`, 'x'.repeat(size)); n++; } catch { break; }
      }
    }
    return n;
  });
  expect(filled).toBeGreaterThan(0);
  await toggle('Namen des Anrufers zeigen');
  await toggle('Ruhezeiten an');
  await expect(card).toHaveCount(1);
  // The choices take effect although the store refused them.
  await expect(host.getByRole('switch', { name: 'Namen des Anrufers zeigen' })).not.toBeChecked();
  await expect(host.getByRole('switch', { name: 'Ruhezeiten an' })).toBeChecked();

  await page.evaluate((n) => { for (let i = 0; i < n; i++) localStorage.removeItem(`aregoland_pruef_fill${i}`); }, filled);
  await toggle('Termin-Namen in der Erinnerung zeigen');
  await expect(card).toHaveCount(0);
  const stored = await page.evaluate(() => [localStorage.getItem('aregoland_notif_content'), localStorage.getItem('aregoland_quiet_hours')]);
  expect(JSON.parse(stored[0]!).caller_name).toBe(false);
  expect(JSON.parse(stored[1]!).enabled).toBe(true);
});
