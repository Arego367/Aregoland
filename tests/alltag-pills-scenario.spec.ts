import { test, expect } from '@playwright/test';

/**
 * 4927u: the test-device scenario `calendar.pills` (card 5 5.1, 5.2) runs
 * green in a real page — how a Monat and a Woche pill lay out start time,
 * place and name — and names its sections. It reads and writes nothing of the
 * person's.
 */
test('Alltag pills scenario: green on the app, names its sections', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'calendar.pills');
    if (!s) return 'missing';
    if (!['5.1', '5.2'].every((x) => s.sections.includes(x))) return `the scenario names ${JSON.stringify(s.sections)}`;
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
