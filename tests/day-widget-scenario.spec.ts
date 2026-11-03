import { test, expect } from '@playwright/test';

/**
 * 4170c: the test-device scenario `calendar.widget` (card 5 5.56, 5.84) runs
 * green in a real page — the rolling days start today and carry one more than
 * shown, the month grids are whole weeks with every day, a name leaves only
 * with the switch on, the shell's snapshot is complete — and names its
 * sections, so a change to them lifts it (3550).
 *
 * Measured mutant (shipped: tests/mutants/tests/day-widget-scenario.spec.ts.patch):
 * `askInTaskSession` always asks with names on → `names` goes red.
 */
test('day widget: green on the app and names 5.56, 5.84', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'calendar.widget');
    if (!s) return 'missing';
    for (const sec of ['5.56', '5.84']) if (!s.sections.includes(sec)) return `the scenario does not name ${sec}`;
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
