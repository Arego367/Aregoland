import { test, expect } from '@playwright/test';

/**
 * 3767i: the test-device scenario `connection.p2p-frames` (card 0.134.6) runs
 * green in a real page — the compact frame, the outer frame, the Olm frame
 * types and the ECDH line key with its relay frame, all on this bundle's
 * start module — and leaves no stored value behind.
 */
test('p2p frames: green on the app, and nothing is stored', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const stored = () => page.evaluate(() => JSON.stringify(Object.keys(localStorage).sort()));
  const before = await stored();
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.p2p-frames');
    if (!s) return 'missing';
    if (!s.sections.includes('0.134') || !s.sections.includes('0.134.6')) return 'the scenario does not name 0.134 and 0.134.6';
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
  expect(await stored()).toEqual(before);
});
