import { test, expect } from '@playwright/test';

/**
 * 3764m: the test-device scenario `connection.cloud-index` (card 10.29) runs
 * green in a real page — the folder view guess, the effective mode, the top
 * folder's bookmark mode and the seven index pots, all on this bundle's core —
 * and the person's index is the same after it as before (it only reads).
 */
test('cloud index: green on the app, and the index is only read', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  // A folder of one's own, so the index step has a record to look up.
  await page.evaluate(async () => {
    const { whenCards } = await import('/src/app/lib/core/app-core.ts');
    await whenCards();
    const { saveAndBroadcastRecord } = await import('/src/app/lib/cloud-index-sync.ts');
    const saved = saveAndBroadcastRecord('folder', {
      id: 'folder-3764m', parentFolderId: null, name: 'Indexprobe', storageProvider: 'local',
      storageConfig: null, createdAt: Date.now(),
    } as never);
    if (!saved) throw new Error('folder not saved');
  });
  const index = () => page.evaluate(async () => {
    const { CLOUD_INDEX_KINDS, readRecords } = await import('/src/app/lib/cloud-index-sync.ts');
    return Object.fromEntries(CLOUD_INDEX_KINDS.map((k) => [k, JSON.stringify(readRecords(k))]));
  });
  const before = await index();
  expect(before.folder).toContain('folder-3764m');
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.cloud-index');
    if (!s) return 'missing';
    if (!s.sections.includes('10.*') || !s.sections.includes('10.29')) return 'the scenario does not name card 10 and 10.29';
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
  expect(await index()).toEqual(before);
});
