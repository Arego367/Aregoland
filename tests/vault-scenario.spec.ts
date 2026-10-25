import { test, expect } from '@playwright/test';

/**
 * 3750d (card 13): the test-device scenario `connection.vault` runs green in a
 * real page — an entry with a 2FA code written, read back, its code checked
 * against RFC 6238 and the extension's copy, the setup link, the generator,
 * the code taken off, a customer card kept and removed, the entry deleted —
 * and the vault is the same after it as before.
 */
test('vault: green on the app, and the vault comes back as it was', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const state = () => page.evaluate(async () => {
    const { whenCards } = await import('/src/app/lib/core/app-core.ts');
    await whenCards();
    const e = await import('/src/app/lib/passwords/entries.ts');
    const c = await import('/src/app/lib/passwords/cards.ts');
    return { entries: e.loadPasswordEntries().map((x) => x.id), cards: c.loadVaultCards().map((x) => x.id) };
  });
  const before = await state();
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.vault');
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
