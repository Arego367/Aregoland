import { test, expect } from '@playwright/test';

/**
 * 3748e: the test-device scenario `connection.world` (card 7) runs green in a
 * real page — an own filter saved and read back, its override only lowering
 * the ceiling, the show search and the feed below it, an item into an own list
 * and out again, a seen mark set and taken back — and the world is the same
 * after it as before.
 */
test('world: green on the app, and the world comes back as it was', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const state = () => page.evaluate(async () => {
    const { whenCards } = await import('/src/app/lib/core/app-core.ts');
    await whenCards();
    const w = await import('/src/app/lib/world-storage.ts');
    return {
      filters: w.listFilters().map((f) => f.id),
      lists: w.listLists().map((l) => `${l.id}:${l.itemIds.join(',')}`),
      seen: w.listSeen().map((r) => r.itemId),
    };
  });
  const before = await state();
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.world');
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
