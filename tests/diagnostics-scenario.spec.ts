import { test, expect } from '@playwright/test';

/**
 * 3722f: the test-device scenario `connection.diagnostics` (2.3.6) runs green
 * in a real page — a probe's switch and „Automatisch senden" round-trip, a
 * line lands in the shareable text, codes/ids/foreign hosts are masked — and
 * both switches are the same after it as before.
 */
test('diagnostics: green on the app, and the switches come back as they were', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const switches = () => page.evaluate(async () => {
    const d = await import('/src/app/lib/diagnostics.ts');
    const a = await import('/src/app/lib/diagnostics-auto-send.ts');
    return { probe: d.isProbeEnabled('connection'), auto: a.isDiagnosticsAutoSendOn() };
  });
  const before = await switches();
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.diagnostics');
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
  expect(await switches()).toEqual(before);
});
