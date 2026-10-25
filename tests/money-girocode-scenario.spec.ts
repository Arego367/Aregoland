import { test, expect } from '@playwright/test';

/**
 * 3730d: the test-device scenario `connection.money-girocode` (card 9) runs
 * green in a real page — the donation code built, read back as ours, a
 * foreign code read as foreign, a non-code read as none — through the core's
 * cards module.
 */
test('money girocode: green on the app', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.money-girocode');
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
});
