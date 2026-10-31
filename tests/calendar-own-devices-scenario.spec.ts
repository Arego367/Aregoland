import { test, expect } from '@playwright/test';

/**
 * 4098d: the test-device scenario `calendar.own-devices` (card 5 5.32, 5.81)
 * runs green in a real page — the seven calendar pots travel, the device
 * sync offers what is stored (appointments, and the received invitations
 * read through the core's cards module), a change carries a fresh stamp —
 * and names the sections, so a change to them lifts it (3550). The page
 * starts the calendar pots as the app start does (`initCalendarSync`). It
 * writes nothing: the stored appointments and invitations are the same
 * after it as before.
 *
 * Measured mutant (shipped: tests/mutants/tests/calendar-own-devices-scenario.spec.ts.patch):
 * the invitations pot is no longer registered → `pots` goes red.
 */
test('calendar on the own devices: green on the app, nothing written', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const stored = () => page.evaluate(() => [localStorage.getItem('aregoland_calendar_events'), localStorage.getItem('aregoland_calendar_invitations')]);
  const before = await stored();
  const result = await page.evaluate(async () => {
    const { initCalendarSync } = await import('/src/app/lib/calendar-sync.ts');
    initCalendarSync();
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'calendar.own-devices');
    if (!s) return 'missing';
    if (!['5.32', '5.81'].every((x) => s.sections.includes(x))) return 'the scenario does not name 5.32 and 5.81';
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
