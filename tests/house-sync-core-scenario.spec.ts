import { test, expect } from '@playwright/test';

/**
 * 4007i: the test-device scenario `connection.house-sync-core` (card 6, 6.141)
 * runs green in a real page — the house sync's audience, chat merge and roster
 * on the start module — and the stored houses are the same after it as before.
 */
test('house sync core: green on the app, and the houses stay as they were', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const houses = () => page.evaluate(() => localStorage.getItem('aregoland_spaces'));
  const before = await houses();
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.house-sync-core');
    if (!s) return 'missing';
    const ctl = new AbortController();
    let at = '';
    try {
      await s.run({ role: 'test', signal: ctl.signal, step: async (name, fn) => { at = name; return fn(); } });
      return 'green';
    } catch (err) {
      return `${at}: ${(err as Error).message}`;
    }
  });
  expect(result).toBe('green');
  expect(await houses()).toEqual(before);
});
