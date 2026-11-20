import { test, expect } from '@playwright/test';

/**
 * 4928u: the test-device scenario `connection.sync-history` (0.134.8 part 4a)
 * runs green in a real page — on a fresh history and after own changes were
 * written — and it records nothing: the stored history is the same after it
 * as before.
 */
async function runScenario(page: import('@playwright/test').Page) {
  return page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.sync-history');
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
}

test('sync history: green fresh and after changes, and it records nothing', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.evaluate(async () => (await import('/src/app/lib/core/app-core.ts')).whenCards());
  expect(await runScenario(page)).toBe('green');
  // Own changes recorded and written: the stored history is read against the core.
  await page.evaluate(async () => {
    const e = await import('/src/app/lib/sync-engine.ts');
    const pot = e.definePot<{ id: string; updatedAt: string }>('scenario_probe_4928u');
    e.registerJsonArrayPot({ pot, storageKey: 'aregoland_scenario_probe_4928u' as never });
    for (const id of ['a', 'b', 'c']) e.syncUpsert(pot, { id, updatedAt: new Date().toISOString() });
    e.flushSyncHistory();
  });
  const stored = () => page.evaluate(() => localStorage.getItem('aregoland_sync_history_v1'));
  const before = await stored();
  expect(before).toContain('scenario_probe_4928u');
  expect(await runScenario(page)).toBe('green');
  await page.evaluate(async () => (await import('/src/app/lib/sync-engine.ts')).flushSyncHistory());
  expect(await stored()).toBe(before);
});
