import { test, expect } from '@playwright/test';

/**
 * 3770l: the test-device scenario `calendar.series` (card 5.5, 5.5.1, 5.25,
 * 5.26) runs green in a real page — a weekly series, the „Diesen und alle
 * zukünftigen" cut, an appointment's pieces per day and the cap of an endless
 * duration, all on this bundle's cards module — and names the whole card, so
 * a change to card 5 lifts it (3550). It saves nothing: the person's
 * appointments are the same after it as before.
 */
test('calendar series: green on the app, and nothing is saved', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const events = () => page.evaluate(async () => {
    const { whenCards } = await import('/src/app/lib/core/app-core.ts');
    await whenCards();
    const { loadCalendarEvents } = await import('/src/app/lib/calendar-events-store.ts');
    return JSON.stringify(loadCalendarEvents());
  });
  const before = await events();
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'calendar.series');
    if (!s) return 'missing';
    if (!s.sections.includes('5.*') || !s.sections.includes('5.5.1')) return 'the scenario does not name card 5 and 5.5.1';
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
  expect(await events()).toBe(before);
});
