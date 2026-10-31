import { test, expect } from '@playwright/test';

/**
 * 4111m: the test-device scenario `calendar.bar` (card 5 5.3, 0.1.35,
 * 0.1.108) runs green in a real page — the view tabs drawn as symbols with
 * their names read out, and the bar's short dates — and names the sections,
 * so a change to them lifts it (3550). It reads and writes nothing of the
 * person's.
 *
 * Measured mutant (shipped: tests/mutants/tests/alltag-bar-scenario.spec.ts.patch):
 * the tabs ignore `symbolsOnly` and show their words → `tabs` goes red.
 */
test('Alltag bar scenario: green on the app, names its sections', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'calendar.bar');
    if (!s) return 'missing';
    if (!['5.3', '0.1.35', '0.1.108'].every((x) => s.sections.includes(x))) return `the scenario names ${JSON.stringify(s.sections)}`;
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
