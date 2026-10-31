import { test, expect } from '@playwright/test';

/**
 * 2828f: the test-device scenario `family.cost-split` (card 11 11.22) runs
 * green in a real page — the cent split, an expense as pair debts, a
 * settlement counted only once confirmed, and a debtor who is no contact
 * keeping the name the expense brought — and names 11.22, so a change to it
 * lifts it (3550).
 *
 * Measured mutant (shipped: tests/mutants/tests/cost-split-scenario.spec.ts.patch):
 * `costStoredName` back to „nothing known" → `names` goes red.
 */
test('cost split: green on the app and names 11.22', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'family.cost-split');
    if (!s) return 'missing';
    if (!s.sections.includes('11.22')) return 'the scenario does not name 11.22';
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
