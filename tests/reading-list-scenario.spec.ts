import { test, expect } from '@playwright/test';

/**
 * 4433ae: the test-device scenario `connection.reading-list` (0.1.116) runs
 * green in a real page — a fast read shows no placeholder, a slow one grey
 * rows and then the list, past 10 s the notice. Its mutant patch shows the
 * grey rows at once (no 150 ms), and the scenario goes red at „quiet".
 */
test('reading list: green in a real page', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.reading-list');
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
