import { test, expect } from '@playwright/test';

/**
 * 5812aw: the test-device scenario `calendar.page-pattern` (card 0 App Module
 * 0.1.124 „The page pattern", 0.1.8, 5.25, 5.27) runs green in a real page —
 * the appointment as a page with card heads and the bottom bar, deleting
 * asking in that bar in two stages without a window, „Farbe wählen" as a page —
 * and names its sections, so a change to them lifts it (3550). It reads and
 * writes nothing of the person's.
 */
test('Page pattern scenario: green on the app, names its sections', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'calendar.page-pattern');
    if (!s) return 'missing';
    if (!['0.1.124', '0.1.8', '5.25', '5.27'].every((x) => s.sections.includes(x))) return `the scenario names ${JSON.stringify(s.sections)}`;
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
