import { test, expect } from '@playwright/test';

/**
 * 3747e: the test-device scenario `connection.pairing-guards` (card 2) runs
 * green in a real page — the typed short code, the confirmation's proof, the
 * own device code and a changed one, the anchor inbox, the vault fingerprint.
 */
test('pairing guards: green on the app', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.pairing-guards');
    if (!s) return 'missing';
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
