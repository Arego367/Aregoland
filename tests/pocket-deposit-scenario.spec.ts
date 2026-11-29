import { test, expect } from '@playwright/test';

/**
 * 5489: the test-device scenario `family.pocket-deposit` (card 11 11.14) runs
 * green in a real page — a guardian's deposit raises the balance, a deposit
 * from the child over the line is refused, a deposit is corrected like every
 * booking, and the test child's records are gone at the end — and names
 * 11.14, so a change to it lifts it (3550).
 *
 * Measured mutant (shipped: tests/mutants/tests/pocket-deposit-scenario.spec.ts.patch):
 * `applyPocketMoneyEntryFromPeer` no longer hands the sender's role on (every
 * sender a guardian) → `child` goes red.
 */
test('pocket deposit: green on the app and names 11.14', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'family.pocket-deposit');
    if (!s) return 'missing';
    if (!s.sections.includes('11.14')) return 'the scenario does not name 11.14';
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
