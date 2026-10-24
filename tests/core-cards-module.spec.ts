import { test, expect, type Page } from '@playwright/test';

/**
 * 3642by (card 0.134.5, CEO 3642bz): the core's cards module — the cards the
 * first screen does not need — loads right after the first paint.
 *
 *   C1  after the start the module stands, nobody was told anything;
 *   C2  while the module cannot load (its .wasm refused), the person is told
 *       once and the module is not there; once it comes (a retry, or at once
 *       on „online"), it stands and the notice goes.
 *   C3  (3729, card 8 the first card in it) a tap on the Entdecken tile while
 *       the module is missing shows the screen's loading state — no
 *       „Entdecken" heading, no empty list; once the module comes, Entdecken
 *       opens.
 *   C4  (3723, card 0's reports and support in it, 3642bz) Hilfe waits the
 *       same way: while the module is missing, „Hilfe" from the menu shows
 *       the loading state — no help page, no error screen; once the module
 *       comes, Hilfe opens.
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

test('C3 Entdecken waits in its loading state for the cards module', async ({ page }) => {
  test.setTimeout(90_000);
  await openAt18(page);
  let refuse = true;
  await page.route('**/aregoland_cards_bg*.wasm*', (r) => (refuse ? r.abort() : r.continue()));
  await page.goto('/');
  await page.getByTestId('dashboard-tile-discover').click();
  const heading = page.getByRole('heading', { name: 'Entdecken', exact: true });
  // The screens' loading state (App's Suspense fallback).
  const loading = page.locator('div.min-h-dvh[aria-busy="true"]');
  await expect(loading).toBeVisible({ timeout: 10_000 });
  // Long enough for the screen chunk to have come, were it not waiting.
  await page.waitForTimeout(2_000);
  await expect(loading).toBeVisible();
  await expect(heading).toHaveCount(0);
  await expect(page.getByText('Alle Kategorien sind ausgeblendet.')).toHaveCount(0);
  await expect(page.getByText('Auf diesem Bildschirm ist ein Fehler aufgetreten.')).toHaveCount(0);
  expect(await ready(page)).toBe(false);
  refuse = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(heading).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Freundschaften')).toBeVisible();
});

test('C4 Hilfe waits in its loading state for the cards module', async ({ page }) => {
  test.setTimeout(90_000);
  await openAt18(page);
  let refuse = true;
  await page.route('**/aregoland_cards_bg*.wasm*', (r) => (refuse ? r.abort() : r.continue()));
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-discover"]', { state: 'visible' });
  await page.click('[data-app-menu="header"]');
  await page.getByText('Hilfe', { exact: true }).last().click();
  const help = page.getByText('Wie können wir helfen?');
  const loading = page.locator('div.min-h-dvh[aria-busy="true"]');
  await expect(loading).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(2_000);
  await expect(loading).toBeVisible();
  await expect(help).toHaveCount(0);
  await expect(page.getByText('Auf diesem Bildschirm ist ein Fehler aufgetreten.')).toHaveCount(0);
  expect(await ready(page)).toBe(false);
  refuse = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(help).toBeVisible({ timeout: 30_000 });
});
