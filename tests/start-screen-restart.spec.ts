import { test, expect, type Page } from '@playwright/test';

/**
 * 4872 (Aras 4872a): after a restart the app opens what the setting
 * „Startbildschirm" names — never just the last place. Only a reload inside
 * the SAME run (the page reloads, the process lives on) comes back to the
 * remembered spot (`ui-restore.ts`, run mark in sessionStorage).
 *
 * A second page of the same browser context is the restart here: it shares
 * localStorage (the stored spot and the setting) but starts a fresh
 * sessionStorage — exactly what a new app process sees.
 */

/** Behind the test address stands only Vite, no signaling server. */
async function stubServer(page: Page): Promise<void> {
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/identity/revocation-check', (r) => r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }));
  await page.route('**/identity/suspension-check', (r) => r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }));
}

async function setUp(page: Page, startScreen: string | null): Promise<void> {
  await stubServer(page);
  await page.goto('/');
  await page.evaluate(async ({ startScreen }) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Start Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' });
    if (startScreen) {
      const { saveStartScreen } = await import('/src/app/lib/start-screen.ts');
      saveStartScreen(startScreen);
    }
    // The person was last on the People list.
    const { rememberScreen } = await import('/src/app/lib/ui-restore.ts');
    rememberScreen({ screen: 'menschen', returnTo: 'dashboard' });
  }, { startScreen });
}

/**
 * Start the app and expect it to settle on `expected`. The spot is applied one
 * macrotask after the start effect — on a loaded machine later than any fixed
 * wait (4873bm), so the screen is polled; the settle time stays so a jump that
 * comes late still shows on a „dashboard" answer.
 */
async function expectScreenAfterStart(page: Page, expected: string): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => !!document.documentElement.dataset.screen);
  await page.waitForTimeout(600);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.dataset.screen), { timeout: 10_000 })
    .toBe(expected);
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => document.documentElement.dataset.screen)).toBe(expected);
}

for (const [setting, expected] of [[null, 'dashboard'], ['calendar', 'calendar'], ['dashboard', 'dashboard']] as const) {
  test(`restart opens the setting (${setting ?? 'none'}), not the last place`, async ({ page, context }) => {
    await setUp(page, setting);
    // Same run: a reload comes back to the place.
    await expectScreenAfterStart(page, 'menschen');
    // New run: the setting, never the last place. The first window closes
    // first — the app runs in one window only (a second shows „in einem
    // anderen Fenster offen").
    await page.close();
    const fresh = await context.newPage();
    await stubServer(fresh);
    await expectScreenAfterStart(fresh, expected);
  });
}
