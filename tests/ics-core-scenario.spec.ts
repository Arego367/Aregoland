import { test, expect } from '@playwright/test';

/**
 * 4022e: the test-device scenario `calendar.ics-core` (card 5 5.19, 5.42,
 * 5.77) runs green in a real page — a foreign file's series, changed and
 * cancelled occurrences, a UTC time, a re-import that keeps colour and
 * reminders, an export that shows a shielded series only as busy blocks and
 * lets no title inject a line, all on this bundle's cards module — and names
 * the sections, so a change to them lifts it (3550). It writes nothing: the
 * appointments are the same after it as before.
 */
test('ics core: green on the app, and the appointments stay as they were', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const events = () => page.evaluate(() => localStorage.getItem('aregoland_calendar_events'));
  const before = await events();
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'calendar.ics-core');
    if (!s) return 'missing';
    if (!['5.19', '5.42', '5.77'].every((x) => s.sections.includes(x))) return 'the scenario does not name 5.19, 5.42 and 5.77';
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
