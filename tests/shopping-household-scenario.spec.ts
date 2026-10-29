import { test, expect } from '@playwright/test';

/**
 * 4020: the test-device scenario `calendar.shopping-household` (card 5 5.62,
 * 5.75) runs green in a real page — two rosters merge per device, two
 * people's ticks both stay, a stranger is no member and a packet out of shape
 * is refused, all on this bundle's cards module — and names both sections,
 * so a change to them lifts it (3550). It saves nothing: the person's list
 * and household are the same after it as before.
 */
test('shopping household: green on the app, and nothing is saved', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const stored = () => page.evaluate(async () => {
    const { whenCards } = await import('/src/app/lib/core/app-core.ts');
    await whenCards();
    const { loadShoppingItems, loadShoppingMembers } = await import('/src/app/lib/shopping-list.ts');
    return JSON.stringify([loadShoppingItems(), loadShoppingMembers()]);
  });
  const before = await stored();
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'calendar.shopping-household');
    if (!s) return 'missing';
    if (!s.sections.includes('5.62') || !s.sections.includes('5.75')) return 'the scenario does not name 5.62 and 5.75';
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
  expect(await stored()).toBe(before);
});
