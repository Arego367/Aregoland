import { test, expect } from '@playwright/test';

/**
 * The demo's family tasks are group tasks of „Familie Wilkat" (4698, card
 * 0.1.119; found by the designer at 4698an): the group card lists them, and
 * Alltag keeps only Aras' own task under „Eigene Aufgaben". Before, the demo
 * seed gave them no group id, so they stood in Alltag and the group card said
 * „Keine offenen Aufgaben".
 *
 * Runs as:  npx playwright test tests/demo-group-tasks.spec.ts
 */

test('the demo family tasks stand in „Familie Wilkat", not in Alltag', async ({ page }) => {
  await page.goto('/?demo=1');
  await expect.poll(() => page.evaluate(() => {
    try { return JSON.parse(localStorage.getItem('aregoland_tasks') || '[]').length; } catch { return 0; }
  }), { timeout: 20_000 }).toBeGreaterThan(0);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_tasks') || '[]') as Array<{ title: string; groupId?: string }>);
  expect(stored.find((t) => t.title === 'Zimmer aufräumen')?.groupId).toBeTruthy();
  expect(stored.find((t) => t.title === 'Emmas Schwimmsachen suchen')?.groupId).toBeUndefined();

  await page.getByTestId('dashboard-tile-kreis').click();
  await page.getByRole('button').filter({ hasText: 'Familie Wilkat' }).first().click();
  const card = (title: string) => page.locator('[data-task-card]').filter({ hasText: title });
  await expect(card('Zimmer aufräumen')).toBeVisible();
  await expect(card('Geschenk für Schulfest besorgen')).toBeVisible();
  await expect(page.getByText('Keine offenen Aufgaben')).toHaveCount(0);
});
