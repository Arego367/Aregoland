import { test, expect } from '@playwright/test';

/**
 * 4123: the test-device scenario `family.timetable-subjects` (card 11 11.31,
 * 11.59; 0.1.37) runs green in a real page — a subject's things on its own
 * lessons, a plan from before keeping its things, the week switching every
 * Monday, the view staying on the device, the time field's places — on this
 * bundle's cards module, and names 11.31 and 0.1.37, so a change to them
 * lifts it (3550). It leaves nothing: the test group holds no plan after it.
 */
test('timetable subjects: green on the app, and nothing is left', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'family.timetable-subjects');
    if (!s) return 'missing';
    if (!s.sections.includes('11.31') || !s.sections.includes('0.1.37')) return 'the scenario does not name 11.31 and 0.1.37';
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
  const left = await page.evaluate(async () => {
    const { loadTimetablePlans } = await import('/src/app/lib/group-timetable.ts');
    return loadTimetablePlans('testlauf-stundenplan-4123').length;
  });
  expect(left).toBe(0);
});
