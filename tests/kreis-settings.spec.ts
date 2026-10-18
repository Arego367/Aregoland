/**
 * Einstellungen › Kreis (1490bf, card 0.1.105 / 11.9).
 *
 * Holds: the page is reached from Settings (row „Kreis" among the modules); it
 * is an accordion with its summaries; „Original immer holen" and the default
 * of „Bleibt klein" are stored on this device and their summaries follow;
 * the place of „Große Dateien laden" is named, not copied.
 *
 * Runs as:  npx playwright test tests/kreis-settings.spec.ts
 */
import { test, expect } from '@playwright/test';

test('Einstellungen › Kreis: Originale and Teilen', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/kreis-settings.mount.ts');
    await (m as never as { mount: () => Promise<void> }).mount();
  });
  const host = page.locator('#tmp-1490bf');
  await host.getByRole('button', { name: 'Kreis', exact: true }).click();
  await expect(host.getByRole('heading', { name: 'Kreis' })).toBeVisible();
  await expect(host.getByText('Klein holen, Original nachfragen')).toBeVisible();
  await expect(host.getByText('Klein und Original')).toBeVisible();

  await host.getByRole('button', { name: /Originale/ }).click();
  await expect(host.getByText('Ab welcher Größe gefragt wird, stellst du unter Einstellungen › App › Große Dateien laden ein.')).toBeVisible();
  await host.getByRole('switch', { name: 'Original immer holen' }).click();
  await expect(host.getByRole('switch', { name: 'Original immer holen' })).toHaveAttribute('aria-checked', 'true');
  expect(await page.evaluate(() => localStorage.getItem('aregoland_moments_original_always'))).toBe('1');

  await host.getByRole('button', { name: /Teilen/ }).click();
  // One section open at a time (0.1.61).
  await expect(host.getByRole('switch', { name: 'Original immer holen' })).toHaveCount(0);
  await host.getByRole('switch', { name: 'Bleibt klein' }).click();
  await expect(host.getByRole('switch', { name: 'Bleibt klein' })).toHaveAttribute('aria-checked', 'true');
  expect(await page.evaluate(() => localStorage.getItem('aregoland_moments_keep_small_default'))).toBe('1');
  await expect(host.getByText('Bleibt klein', { exact: true }).first()).toBeVisible();
});
