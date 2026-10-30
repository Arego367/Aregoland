import { test, expect } from '@playwright/test';

/**
 * 4071: the test-device scenario `family.group-timetable` (card 11 11.31,
 * 11.59) runs green in a real page — a plan with a lesson and what to bring,
 * an older grid row that never beats the newer one stored, a removal from a
 * member who did not create the plan not taken, the day's ticks — on this
 * bundle's cards module, and names 11.31 and 11.59, so a change to them lifts
 * it (3550). It leaves nothing: the test group holds no plan after it.
 */
test('group timetable: green on the app, and nothing is left', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'family.group-timetable');
    if (!s) return 'missing';
    if (!s.sections.includes('11.31') || !s.sections.includes('11.59')) return 'the scenario does not name 11.31 and 11.59';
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
    return loadTimetablePlans('testlauf-stundenplan').length;
  });
  expect(left).toBe(0);
});
