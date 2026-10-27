import { test, expect } from '@playwright/test';

/**
 * 3825k: the test-device scenario `connection.link-safety` (card 2 2.4.47,
 * card 7's core part `links`) runs green in a real page — an address and a
 * list line read as the right host, a small table of its own built and
 * asked, the device's overview read — and the switch and the overview are
 * the same after it as before (nothing downloaded, nothing sent).
 */
test('link safety: green on the app, switch and overview untouched', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const state = () => page.evaluate(() => ({
    on: localStorage.getItem('aregoland_link_safety'),
    lists: localStorage.getItem('aregoland_link_safety_lists'),
  }));
  const before = await state();
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.link-safety');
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
  expect(await state()).toEqual(before);
});
