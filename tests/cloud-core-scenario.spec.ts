import { test, expect } from '@playwright/test';

/**
 * 3835bw: the test-device scenario `connection.cloud-core` (card 10) runs
 * green in a real page — the restore's allow-list, the listing, the parts'
 * binding, the offload filter and plan, the restore answer, the cutting and
 * the media holder pot (10.46, 5441c),
 * all on this bundle's core — and the person's own stores are the same after
 * it as before (it works on a stand-in store only).
 */
test('cloud core: green on the app, and nothing of the person is touched', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const mine = () => page.evaluate(() => {
    const keys = ['aregoland_identity', 'aregoland_contacts', 'aregoland_account_secret', 'aregoland_fsk', 'aregoland_media_holders'];
    return Object.fromEntries(keys.map((k) => [k, localStorage.getItem(k)]));
  });
  const before = await mine();
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.cloud-core');
    if (!s) return 'missing';
    if (!s.sections.includes('10.*')) return 'the scenario does not name card 10 as a whole';
    if (!s.sections.includes('10.46')) return 'the scenario does not name the media holder pot (10.46)';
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
  expect(await mine()).toEqual(before);
});
