import { test, expect } from '@playwright/test';

/**
 * 4169f: the test-device scenario `calendar.birthdays` (card 5 5.11, 5.31,
 * 5.84) runs green in a real page — impossible days refused, 29 February on
 * 28 February in a common year, the new age on the day itself, a reminder a
 * month before 31 March on the last day of February at the same time, the
 * shown birthdays only switched on and only with readable dates, the old
 * subscriptions ended only once — and names its sections, so a change to them
 * lifts it (3550).
 *
 * Measured mutant (shipped: tests/mutants/tests/day-birthdays-scenario.spec.ts.patch):
 * `endInAppCalendarSubscriptions` fires its event on every call → `subs` goes red.
 */
test('day birthdays: green on the app and names 5.11, 5.31, 5.84', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'calendar.birthdays');
    if (!s) return 'missing';
    for (const sec of ['5.11', '5.31', '5.84']) if (!s.sections.includes(sec)) return `the scenario does not name ${sec}`;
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
