import { test, expect } from '@playwright/test';

/**
 * 4092: the test-device scenario `connection.mesh-pieces` (card 2 part 7d
 * under 2.10, 0.133) runs green in a real page — a 150,010-character frame
 * cut into four pieces by this bundle's core, put back together shuffled and
 * with a repeat exactly once, a wrong total, a broken piece and a dropped
 * room handing nothing up — and names the sections, so a change to them
 * lifts it (3550). It stores nothing: no key of its test room or frames
 * stands in the page's storage afterwards.
 *
 * Measured mutant (shipped: tests/mutants/tests/mesh-pieces-scenario.spec.ts.patch):
 * `dropFramePieces` drops nothing → `drop` goes red.
 */
test('mesh pieces: green on the app, and nothing stored', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const traces = () => page.evaluate(() => Object.keys(localStorage).filter((k) => /testlauf|__dsc/i.test(k) || /testlauf-stuecke|__dsc/.test(localStorage.getItem(k) ?? '')));
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.mesh-pieces');
    if (!s) return 'missing';
    if (!['2.10', '0.133'].every((x) => s.sections.includes(x))) return 'the scenario does not name 2.10 and 0.133';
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
  expect(await traces()).toEqual([]);
});
