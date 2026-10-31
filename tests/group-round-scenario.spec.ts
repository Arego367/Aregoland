import { test, expect } from '@playwright/test';

/**
 * 2837h: the test-device scenario `family.group-round` (card 11 11.2) runs
 * green in a real page — an entry stands in a group only when all its people
 * other than me are in it, my own devices count neither way, and an area
 * shows two rows and „+N weitere" while an appointment set only for the
 * others keeps its own row — and names 11.2, so a change to it lifts it (3550).
 *
 * Measured mutant (shipped: tests/mutants/tests/group-round-scenario.spec.ts.patch):
 * `inRound` back to „any of them" → `people` goes red.
 */
test('group round: green on the app and names 11.2', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'family.group-round');
    if (!s) return 'missing';
    if (!s.sections.includes('11.2')) return 'the scenario does not name 11.2';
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
