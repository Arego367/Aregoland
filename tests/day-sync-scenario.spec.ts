import { test, expect } from '@playwright/test';

/**
 * 4100c: the test-device scenario `calendar.day-sync` (card 5 5.32, 5.38,
 * 5.85) runs green in a real page — two devices' ticks on different days of
 * one series both kept, a record a deletion note is as young as kept out, a
 * resync that gives a stranger nothing and cuts 25 to a packet, a stamp text
 * `__proto__` answered once — and names its sections, so a change to them
 * lifts it (3550).
 *
 * Measured mutant (shipped: tests/mutants/tests/day-sync-scenario.spec.ts.patch):
 * `mergeTaskReplicas` takes the incoming replica whole → `merge` goes red.
 */
test('day sync: green on the app and names 5.32, 5.38, 5.85', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'calendar.day-sync');
    if (!s) return 'missing';
    for (const sec of ['5.32', '5.38', '5.85']) if (!s.sections.includes(sec)) return `the scenario does not name ${sec}`;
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
