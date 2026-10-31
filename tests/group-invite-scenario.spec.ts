import { test, expect } from '@playwright/test';

/**
 * 4113, 4175: the test-device scenario `calendar.group-invite` (card 4.81,
 * 11.5) runs green in a real page — a fellow member's Termin asks first, a
 * stranger's too, only a member's group area goes straight in — and names its
 * sections, so a change to them lifts it (3550). It saves nothing: the
 * device's groups are the same after it as before.
 */
test('group invite: green on the app, and nothing is saved', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const stored = () => page.evaluate(async () => {
    const { listGroupIds } = await import('/src/app/lib/menschen-group-members.ts');
    return JSON.stringify(listGroupIds());
  });
  const before = await stored();
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'calendar.group-invite');
    if (!s) return 'missing';
    if (!s.sections.includes('4.81') || !s.sections.includes('11.5')) return 'the scenario does not name 4.81 and 11.5';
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
