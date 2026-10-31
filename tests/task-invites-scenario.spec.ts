import { test, expect } from '@playwright/test';

/**
 * 4099c: the test-device scenario `calendar.task-invites` (card 5 5.41) runs
 * green in a real page — an invite from the line's own device taken with
 * its owner, a foreign sender and a wrong task id refused, a member's status
 * only from its own line, the queue's keys, row and old counter — and names
 * 5.41, so a change to it lifts it (3550).
 *
 * Measured mutant (shipped: tests/mutants/tests/task-invites-scenario.spec.ts.patch):
 * `isTaskInviteConsistent` lets every envelope through → `forged` goes red.
 */
test('task invites: green on the app and names 5.41', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'calendar.task-invites');
    if (!s) return 'missing';
    if (!s.sections.includes('5.41')) return 'the scenario does not name 5.41';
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
