import { test, expect } from '@playwright/test';

/**
 * 4433ab: the test-device scenario `connection.near-view` (0.1.117, 0.1.118)
 * runs green in a real page — boxed tiles read one box height ahead, stay
 * read, the far end does not; a long chat draws its newest 100, more on the
 * way up without a jump, a jump reaches message 3. Its mutant patch observes
 * the tiles against the page again (the margin lost inside a scroll box),
 * and the scenario goes red at „near".
 */
test('near view: green in a real page', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.near-view');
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
