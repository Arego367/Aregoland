import { test, expect, type Page } from '@playwright/test';

/**
 * 3729d: the test-device scenario `connection.discover-categories` (card 8,
 * whole card) runs green in a real page at 18 — the screen's gate gives this
 * device's visible categories — and at 16, where the gate gives nothing; the
 * device's stored choice is the same after it as before.
 */

async function openAt(page: Page, level: 16 | 18): Promise<void> {
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/identity/revocation-check', (r) => r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }));
  await page.route('**/identity/suspension-check', (r) => r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }));
  await page.goto('/');
  await page.evaluate(async (lvl) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Entdecken Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: lvl as 16 | 18, verified: true, verifiedAt: new Date().toISOString(), method: lvl === 18 ? 'eudi' : 'parent' });
  }, level);
}

const stored = (page: Page) => page.evaluate(async () => {
  const { whenCards } = await import('/src/app/lib/core/app-core.ts');
  await whenCards();
  const d = await import('/src/app/lib/discover-categories.ts');
  return JSON.stringify(d.loadDiscoverCategoryPrefs());
});

const runScenario = (page: Page) => page.evaluate(async () => {
  const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
  const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.discover-categories');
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

for (const level of [18, 16] as const) {
  test(`discover-categories: green at ${level}, and the choice comes back as it was`, async ({ page }) => {
    test.setTimeout(90_000);
    await openAt(page, level);
    // A choice of this device's own first: Reisen hidden.
    await page.evaluate(async () => {
      const { whenCards } = await import('/src/app/lib/core/app-core.ts');
      await whenCards();
      const d = await import('/src/app/lib/discover-categories.ts');
      d.saveDiscoverCategoryPrefs(d.loadDiscoverCategoryPrefs().map((p) => (p.id === 'travel' ? { ...p, visible: false } : p)));
    });
    const before = await stored(page);
    expect(await runScenario(page)).toBe('green');
    expect(await stored(page)).toBe(before);
  });
}
