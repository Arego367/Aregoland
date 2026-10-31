import { test, expect } from '@playwright/test';

/**
 * 4136h: the test-device scenario `family.group-areas` (card 11 11.18, 11.19,
 * 11.21, 11.22, 11.23, 11.52; card 4.12) runs green in a real page — each
 * group area's packet of a co-member who is no contact passes the receiver's
 * frame filter, the area's own check keeps a non-member out, a script link and
 * a budget booking without amount are refused, and the household list, the
 * meal suggestion and a plain message of a stranger stay out — and names its
 * sections, so a change to them lifts it (3550).
 *
 * Measured mutant (shipped: tests/mutants/tests/group-areas-scenario.spec.ts.patch):
 * the group-area frames dropped from `coMemberFramePasses` → `pinboard` goes red.
 */
test('group areas: green on the app and names 11.18, 11.19, 11.21, 11.22, 11.23, 11.52', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'family.group-areas');
    if (!s) return 'missing';
    for (const sec of ['11.18', '11.19', '11.21', '11.22', '11.23', '11.52']) if (!s.sections.includes(sec)) return `the scenario does not name ${sec}`;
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
