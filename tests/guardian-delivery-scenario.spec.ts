import { test, expect } from '@playwright/test';

/**
 * 4150c: the test-device scenario `family.guardian-delivery` (card 2 2.10,
 * 2.5.20) runs green in a real page — the final refusals against the healing
 * ones, the one time of a sending, the server request and the held package,
 * a device nobody marked not waiting — and names 2.10, so a change to it
 * lifts it (3550).
 *
 * Measured mutant (shipped: tests/mutants/tests/guardian-delivery-scenario.spec.ts.patch):
 * `devicesAwaitingResend` answers every device as waiting → `waiting` goes red.
 */
test('guardian delivery: green on the app and names 2.10', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'family.guardian-delivery');
    if (!s) return 'missing';
    if (!s.sections.includes('2.10')) return 'the scenario does not name 2.10';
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
