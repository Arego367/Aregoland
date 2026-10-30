import { test, expect } from '@playwright/test';

/**
 * 4024e: the test-device scenario `calendar.room-tasks` (card 5, 5.53/5.79)
 * runs green in a real page — a room task's calendar entry, its ids, a child's
 * entry and the house colour on the cards module — and the stored appointments
 * are the same after it as before.
 */
test('room tasks in the calendar: green on the app, and the appointments stay as they were', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const events = () => page.evaluate(() => localStorage.getItem('aregoland_calendar_events'));
  const before = await events();
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'calendar.room-tasks');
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
  expect(await events()).toEqual(before);
});
