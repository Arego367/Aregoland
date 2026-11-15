import { test, expect, type Page, type Route } from '@playwright/test';

/**
 * „Alter mit EU-Wallet bestätigen" (EudiWalletCard.tsx, 3304b; 3372l test
 * gap), the server's /eudi/sandbox/* doors answered by page.route:
 *   W1 the server cannot run it → the card is not there
 *   W2 start → the wallet code and „Warte auf die Wallet …"; the wallet's
 *      answer FSK 16 without a raise → „Das war schon so gespeichert." (3304i)
 *   W3 the wallet proves no age from 12 → the level stays, said so
 *   W4 the round trip is gone (404) → „Die Zeit ist abgelaufen."
 *   W5 the server refuses the clock → the clock sentence, no code
 */

const M = "/tests/misc-screens.mount.ts";
async function load(page: Page): Promise<void> {
  await page.goto("/");
  await page.evaluate(async (m) => {
    try { await import(m); } catch (e) {
      throw new Error(`Mount helper not loadable — does the dev server serve this work folder? ${String(e)}`);
    }
  }, M);
}
const HOST = "#misc-host";

async function mount(page: Page, ready: boolean, start: { status: number; json: unknown }, status: (r: Route) => Promise<void>) {
  const starts: unknown[] = [];
  await page.route('**/eudi/sandbox/info', (r) => r.fulfill({ status: 200, json: { ready } }));
  await page.route('**/eudi/sandbox/start', async (r) => { starts.push(r.request().postDataJSON()); await r.fulfill(start); });
  await page.route('**/eudi/sandbox/status/**', status);
  await load(page);
  await page.evaluate(async (m) => (await import(m)).mountEudiCard(), M);
  return starts;
}
const OK_START = { status: 200, json: { transaction_id: 'tx-1', wallet_url: 'openid4vp://?request_uri=https%3A%2F%2Fx', expires_at: new Date(Date.now() + 120_000).toISOString() } };
const done = (fsk: number, raised: boolean) => (r: Route) => r.fulfill({ status: 200, json: { state: 'done', proven_fsk: fsk, raised } });

test('W1 not ready → no card', async ({ page }) => {
  await mount(page, false, OK_START, done(16, false));
  await page.waitForTimeout(500);
  await expect(page.getByText('Alter mit EU-Wallet bestätigen')).toHaveCount(0);
});

test('W2 start shows the wallet code, the answer without a raise says so', async ({ page }) => {
  const starts = await mount(page, true, OK_START, done(16, false));
  await page.getByRole('button', { name: 'Mit EU-Wallet bestätigen', exact: true }).click();
  await expect(page.getByText('Warte auf die Wallet …')).toBeVisible();
  await expect(page.getByLabel('Code für die EU-Wallet')).toBeVisible();
  expect(starts).toHaveLength(1);
  await expect(page.getByText('Bestätigt: mindestens 16 Jahre – FSK 16. Das war schon so gespeichert.')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Mit EU-Wallet bestätigen', exact: true })).toHaveCount(0);
});

test('W3 no age from 12 → the level stays', async ({ page }) => {
  await mount(page, true, OK_START, done(0, false));
  await page.getByRole('button', { name: 'Mit EU-Wallet bestätigen', exact: true }).click();
  await expect(page.getByText('Die Wallet hat kein Alter ab 12 bestätigt.', { exact: false })).toBeVisible({ timeout: 10_000 });
});

test('W4 a vanished round trip has run out', async ({ page }) => {
  await mount(page, true, OK_START, (r) => r.fulfill({ status: 404, body: '' }));
  await page.getByRole('button', { name: 'Mit EU-Wallet bestätigen', exact: true }).click();
  await expect(page.getByText('Die Zeit ist abgelaufen. Starte die Bestätigung neu.')).toBeVisible({ timeout: 10_000 });
});

test('W5 a refused clock says to fix the clock', async ({ page }) => {
  await mount(page, true, { status: 400, json: { error: 'timestamp_expired' } }, done(16, false));
  await page.getByRole('button', { name: 'Mit EU-Wallet bestätigen', exact: true }).click();
  await expect(page.getByText('Datum oder Uhrzeit dieses Geräts gehen falsch', { exact: false })).toBeVisible();
  await expect(page.getByLabel('Code für die EU-Wallet')).toHaveCount(0);
});
