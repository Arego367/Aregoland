import { test, expect } from '@playwright/test';

/**
 * 3642cd: the test-device scenario `connection.app-core` (0.134, 2.8, 2.4.2)
 * runs green in a real page — core and cards module up, the age gate, the look
 * stored and put back, the app lock's rules — and the look is the same after
 * it as before.
 */
async function runScenario(page: import('@playwright/test').Page) {
  return page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.app-core');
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
}

test('app core: green on the app, and the look comes back as it was', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  // The look as the app reads it (a fresh page has no record; putting the
  // look back writes the same look as one).
  const look = () => page.evaluate(async () => (await import('/src/app/lib/theme.ts')).loadTheme());
  const before = await look();
  expect(await runScenario(page)).toBe('green');
  expect(await look()).toEqual(before);
});
