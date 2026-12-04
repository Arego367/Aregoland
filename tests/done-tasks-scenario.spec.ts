import { test, expect } from '@playwright/test';

/**
 * 4460do: the test-device scenario `calendar.done-tasks` (card 5 5.57) runs
 * green in a real page — a done task on the day it was done and not on its
 * due date, a series once per ticked occurrence, sub-, list, open and
 * stampless tasks left out, the core's id read back — and names 5.57, so a
 * change to it lifts it (3550). It writes nothing: the stored tasks are the
 * same after it as before.
 */
test('done tasks: green on the app, and the stored tasks stay as they were', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const tasks = () => page.evaluate(() => localStorage.getItem('aregoland_tasks'));
  const before = await tasks();
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'calendar.done-tasks');
    if (!s) return 'missing';
    if (!s.sections.includes('5.57')) return 'the scenario does not name 5.57';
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
  expect(await tasks()).toEqual(before);
});
