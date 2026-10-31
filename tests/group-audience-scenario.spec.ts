import { test, expect } from '@playwright/test';

/**
 * 4161: the test-device scenario `family.group-audience` (card 11, 11.13)
 * runs green in a real page — the ticked people become the audience, all
 * ticked is the whole group, every later send is narrowed to the audience,
 * and only the audience decides my name. It stores and sends nothing.
 */
test('group audience: green on the app', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'family.group-audience');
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
