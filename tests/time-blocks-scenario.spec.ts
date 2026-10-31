import { test, expect } from '@playwright/test';

/**
 * 4025g: the test-device scenario `calendar.time-blocks` (card 5 5.10, 5.58,
 * 5.80) runs green in a real page — a substitute in the paused block's
 * window, a pause that goes with its appointment or passes to the next one,
 * the type a task's block shows, the first block in rank at an overlap, all
 * on this bundle's cards module — and names the sections, so a change to
 * them lifts it (3550). It writes nothing: the stored blocks are the same
 * after it as before.
 *
 * Measured mutant (shipped: tests/mutants/tests/time-blocks-scenario.spec.ts.patch):
 * `blocksOnDate` leaves the substitute out → `substitute` goes red.
 */
test('time blocks: green on the app, and the stored blocks stay as they were', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const blocks = () => page.evaluate(() => [localStorage.getItem('aregoland_calendar_time_blocks'), localStorage.getItem('aregoland_calendar_block_types')]);
  const before = await blocks();
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'calendar.time-blocks');
    if (!s) return 'missing';
    if (!['5.10', '5.58', '5.80'].every((x) => s.sections.includes(x))) return 'the scenario does not name 5.10, 5.58 and 5.80';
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
  expect(await blocks()).toEqual(before);
});
