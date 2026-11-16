import { test, expect } from '@playwright/test';

/**
 * 4938: the test-device scenario `family.timetable-copy` (card 11 11.31) runs
 * green in a real page — „Duplizieren" into the same group („(Kopie)", subjects,
 * times, lessons, free days, holidays and links along) and into another group
 * (the name unchanged, only there) — on this bundle's cards module, and names
 * 11.31, so a change to it lifts it (3550). It leaves nothing behind.
 */
test('timetable copy: green on the app, and nothing is left', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'family.timetable-copy');
    if (!s) return 'missing';
    if (!s.sections.includes('11.31')) return 'the scenario does not name 11.31';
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
    return loadTimetablePlans('testlauf-stundenplan-4938').length + loadTimetablePlans('testlauf-stundenplan-4938-b').length;
  });
  expect(left).toBe(0);
});
