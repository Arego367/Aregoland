import { test, expect, type Page } from '@playwright/test';

/**
 * 3642by (card 0.134.5, CEO 3642bz): the core's cards module — the cards the
 * first screen does not need — loads right after the first paint.
 *
 *   C1  after the start the module stands, nobody was told anything;
 *   C2  while the module cannot load (its .wasm refused), the person is told
 *       once and the module is not there; once it comes (a retry, or at once
 *       on „online"), it stands and the notice goes.
 * The first card moving in (card 8, its own cover) adds: a screen of its
 * cards shows its loading state while the module is missing.
 */

const TOLD = 'Ein Teil der App lädt noch nicht';

async function openAt18(page: Page): Promise<void> {
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/identity/revocation-check', (r) => r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }));
  await page.route('**/identity/suspension-check', (r) => r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }));
  await page.goto('/');
  await page.evaluate(async () => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Karten Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' });
  });
}

const ready = (page: Page) => page.evaluate(async () => (await import('/src/app/lib/core/app-core.ts')).cardsReady());

test('C1 the cards module stands after the start', async ({ page }) => {
  await openAt18(page);
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-discover"]', { state: 'visible' });
  await expect.poll(() => ready(page), { timeout: 20_000 }).toBe(true);
  await expect(page.getByText(TOLD)).toHaveCount(0);
});

test('C2 a cards module that does not load is said, waited for, and then used', async ({ page }) => {
  test.setTimeout(90_000);
  await openAt18(page);
  let refuse = true;
  await page.route('**/aregoland_cards_bg*.wasm*', (r) => (refuse ? r.abort() : r.continue()));
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-discover"]', { state: 'visible' });
  await expect(page.getByText(TOLD).first()).toBeVisible({ timeout: 20_000 });
  expect(await ready(page)).toBe(false);
  // The module comes (the retries are 2 s, 5 s, 15 s, … — or at once on „online").
  refuse = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => ready(page), { timeout: 30_000 }).toBe(true);
  await expect(page.getByText(TOLD)).toHaveCount(0, { timeout: 10_000 });
});
