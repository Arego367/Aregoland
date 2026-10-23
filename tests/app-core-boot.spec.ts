import { test, expect } from '@playwright/test';

/**
 * 3642n (card 0.134 „The app model on the web"): the core starts at boot,
 * before the app's own code, over the web's store door — every module adapter
 * asks it synchronously. Driven in the real page: the same module instance the
 * app uses (Vite serves one URL per module), not a second core.
 */
test('the core is up before the app and runs over the store door', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => document.querySelector('[data-screen]') !== null, null, { timeout: 30_000 });
  const got = await page.evaluate(async () => {
    const m = await import('/src/app/lib/core/app-core.ts');
    const started = m.appCoreStarted();
    let refused = '';
    try {
      // Card 1 is the table of contents — no module, never one.
      m.readCard(1 as never);
    } catch (e) {
      refused = e instanceof Error ? e.message : String(e);
    }
    return { started, cards: m.coreCards(), refused };
  });
  expect(got.started).toBe(true);
  expect(Array.isArray(got.cards)).toBe(true);
  expect(got.refused).toContain('no module card 1');
});

test('the demo starts its core although its network is shut', async ({ page }) => {
  await page.goto('/?demo=1');
  await page.waitForFunction(() => document.querySelector('[data-screen]') !== null, null, { timeout: 30_000 });
  const started = await page.evaluate(async () => (await import('/src/app/lib/core/app-core.ts')).appCoreStarted());
  expect(started).toBe(true);
});
