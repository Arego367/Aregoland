import { test, expect } from '@playwright/test';

/**
 * 4023: the test-device scenario `calendar.wire-guard` (card 5 5.6, 5.73,
 * 5.78) runs green in a real page — a good invitation, a shielded one, a
 * broken date, a sender's forged border mark and the series span limit, all
 * on this bundle's cards module — and names its sections, so a change to them
 * lifts it (3550). It saves nothing: the invitations and appointments are the
 * same after it as before.
 */
test('wire guard: green on the app, and nothing is saved', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const stored = () => page.evaluate(async () => {
    const { whenCards } = await import('/src/app/lib/core/app-core.ts');
    await whenCards();
    const { loadInvitations } = await import('/src/app/lib/calendar-invitations.ts');
    const { loadCalendarEvents } = await import('/src/app/lib/calendar-events-store.ts');
    return JSON.stringify([loadInvitations(), loadCalendarEvents()]);
  });
  const before = await stored();
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'calendar.wire-guard');
    if (!s) return 'missing';
    if (!s.sections.includes('5.6') || !s.sections.includes('5.73')) return 'the scenario does not name 5.6 and 5.73';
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
