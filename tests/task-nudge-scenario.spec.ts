import { test, expect } from '@playwright/test';

/**
 * 4021: the test-device scenario `calendar.task-nudge` (card 5 5.36, 5.76)
 * runs green in a real page — an open task nudges once a day at 11:00, none
 * before a snooze ends, none for a shared task without me, none with the
 * switch off, all on this bundle's cards module — and names both sections,
 * so a change to them lifts it (3550). It writes nothing: the reminder plan
 * is the same after it as before.
 */
test('task nudge: green on the app, and the plan is untouched', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const plan = () => page.evaluate(async () => {
    const { readAllReminders } = await import('/src/app/lib/reminder-store.ts');
    return JSON.stringify(await readAllReminders());
  });
  const before = await plan();
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'calendar.task-nudge');
    if (!s) return 'missing';
    if (!s.sections.includes('5.36') || !s.sections.includes('5.76')) return 'the scenario does not name 5.36 and 5.76';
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
  expect(await plan()).toBe(before);
});
