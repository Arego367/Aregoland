import { test, expect } from '@playwright/test';

/**
 * 3576au: the test-device scenario `connection.select-touch` (0.1.32, 0.1.33)
 * runs green in a real page — a finger set down on a selection field opens
 * nothing, a tap and a mouse press open it. Its mutant patch puts the old
 * touch-down opening back, and the scenario goes red at „scroll".
 */
test('select touch: green in a real page', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.select-touch');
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
