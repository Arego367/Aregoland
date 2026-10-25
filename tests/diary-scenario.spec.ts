import { test, expect } from '@playwright/test';

/**
 * 3732d: the test-device scenario `connection.diary` (card 12) runs green in a
 * real page — an entry written, read back and deleted, the look back and the
 * mood week, an own question added and removed — and the diary is the same
 * after it as before.
 */
test('diary: green on the app, and the diary comes back as it was', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const state = () => page.evaluate(async () => {
    const { whenCards } = await import('/src/app/lib/core/app-core.ts');
    await whenCards();
    const d = await import('/src/app/lib/diary.ts');
    const s = d.loadDiarySettings();
    return { entries: d.loadDiaryEntries().map((e) => e.id), enabled: s.questionsEnabled, questions: s.questions };
  });
  const before = await state();
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.diary');
    if (!s) return 'missing';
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
  expect(await state()).toEqual(before);
});
