import { test, expect } from '@playwright/test';

/**
 * 3645c: the test-device scenario `house.mls-remove` (6.27) runs green in a
 * real page — the shipped ts-mls through the app's loader, a group of three,
 * one device removed alone, its commit carrying an UpdatePath, the removed
 * device locked out. The second check keeps the path reading honest: the
 * commit that only ADDS a device is due no path and must read as without one.
 * Its mutant patch makes `commitCarriesPath` say yes to every commit, and the
 * second check goes red.
 */
test('mls remove: scenario green, path reading honest', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'house.mls-remove');
    if (!s) return { scenario: 'missing', addOnlyPath: null };
    const ctl = new AbortController();
    let at = '';
    let scenario = 'green';
    try {
      await s.run({ role: 'test', signal: ctl.signal, step: async (name, fn) => { at = name; return fn(); } });
    } catch (err) {
      scenario = `${at}: ${(err as Error).message}`;
    }
    const lc = await import('/src/app/lib/testmode/mls-lifecycle.ts');
    const e = await lc.mlsEngine();
    const g = await lc.groupOfThree(e, 'spec-mls-add-only');
    return { scenario, addOnlyPath: await lc.commitCarriesPath(e, g.addViewer, g.addCommit) };
  });
  expect(result.scenario).toBe('green');
  expect(result.addOnlyPath).toBe(false);
});
