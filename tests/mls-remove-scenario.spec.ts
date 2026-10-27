import { test, expect } from '@playwright/test';

/**
 * 3645c: the test-device scenario `house.mls-remove` (6.27) runs green in a
 * real page — the shipped core MLS module (3901a) through the app's adapter, a
 * group of three, one device removed alone, its commit carrying an UpdatePath,
 * the removed device locked out. The second check keeps the path reading
 * honest: a commit that carries NO path must read as without one. The core's
 * own commits always carry one (openmls renews the committer's keys on an add
 * too), so the commit read is the ts-mls add of `mls-legacy.json` — a member's
 * record of the ts-mls days, opened by the core, reads it in its epoch.
 * Its mutant patch makes `commitCarriesPath` say yes to every commit, and the
 * second check goes red.
 */
test('mls remove: scenario green, path reading honest', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'house.mls-remove');
    if (!s) return { scenario: 'missing', noPath: null };
    const ctl = new AbortController();
    let at = '';
    let scenario = 'green';
    try {
      await s.run({ role: 'test', signal: ctl.signal, step: async (name, fn) => { at = name; return fn(); } });
    } catch (err) {
      scenario = `${at}: ${(err as Error).message}`;
    }
    const lc = await import('/src/app/lib/testmode/mls-lifecycle.ts');
    const e = await lc.mlsEngine();
    const v = await (await fetch('/native/shared/generated/vectors/mls-legacy.json')).json();
    const hex = (h: string) => Uint8Array.from(h.match(/../g)!.map((b) => parseInt(b, 16)));
    const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
    const space = (v.groupId as string).replace('aregoland-space:', '');
    const bob = JSON.parse(e.mls_group_open(b64(v.records.bob.encodedState), space)) as { state: string };
    const read = JSON.parse(e.mls_process(b64(bob.state), space, hex(v.line[0].hex))) as { after: { state: string } };
    const addHex = v.line[1].hex as string;
    const addB64 = btoa(String.fromCharCode(...hex(addHex)));
    return { scenario, noPath: await lc.commitCarriesPath(e, { state: read.after.state }, addB64, space) };
  });
  expect(result.scenario).toBe('green');
  expect(result.noPath).toBe(false);
});
