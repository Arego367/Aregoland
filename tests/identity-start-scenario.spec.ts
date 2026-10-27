import { test, expect } from '@playwright/test';

/**
 * 3824k: the test-device scenario `connection.identity-start` (card 2, its
 * identity in the start module, card 0.134.5) runs green in a real page with
 * an identity — the record read twice the same, the guardian fields, the
 * main-device election and its order over a made-up list — and every stored
 * value is the same after it as before (read only).
 */
test('identity start: green on the app, nothing stored', async ({ page }) => {
  test.setTimeout(60_000);
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.goto('/');
  await page.evaluate(async () => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Prüf Identität');
  });
  await page.waitForLoadState('networkidle');
  const stored = () => page.evaluate(() => JSON.stringify(Object.keys(localStorage).sort().map((k) => [k, localStorage.getItem(k)])));
  const before = await stored();
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.identity-start');
    if (!s) return 'missing';
    if (!['2', '2.*', '0.134', '0.134.5'].every((x) => s.sections.includes(x))) return 'the scenario does not name 2, 2.*, 0.134 and 0.134.5';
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
