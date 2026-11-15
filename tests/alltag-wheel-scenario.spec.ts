import { test, expect } from '@playwright/test';

/**
 * 4935: the test-device scenario `calendar.wheel` (card 0.1.55 „Mouse wheel",
 * 5.70) runs green in a real page — the plain wheel pages where nothing
 * scrolls, a burst is one step, a scrolling list keeps the plain wheel while
 * Umschalt + Rad and the wheel across still page, an input keeps its wheel —
 * and names the sections, so a change to them lifts it (3550). It reads and
 * writes nothing of the person's. The wheel itself with real CDP wheel events:
 * `alltag-mausrad.spec.ts`.
 *
 * Measured mutant (shipped: tests/mutants/tests/alltag-wheel-scenario.spec.ts.patch):
 * the plain wheel ignores a scrolling list → `held` goes red.
 */
test('Alltag wheel scenario: green on the app, names its sections', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'calendar.wheel');
    if (!s) return 'missing';
    if (!['0.1.55', '5.70'].every((x) => s.sections.includes(x))) return `the scenario names ${JSON.stringify(s.sections)}`;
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
