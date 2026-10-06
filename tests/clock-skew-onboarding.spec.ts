import { test, expect, type Page } from '@playwright/test';

/**
 * 2955cz — a device whose clock is wrong gets told so at the level choice.
 *
 * The server refuses every signed stamp more than 5 minutes off
 * (`timestamp_expired`). On a fresh account the level choice is the first
 * signed step the person sees; before, it said only „Das hat gerade nicht
 * geklappt. Deine Stufe ist unverändert." — nothing about what to do. Now the
 * reason names date and time (`settings.fskChoiceErrClock`), and the way out
 * („Ohne Änderung weiter") stands as with every other failure.
 *
 * `/fsk/self-set` is answered by a stand-in here: the local dev server has no
 * signaling behind it, and the point is the client's answer to the refusal
 * (measured on dev: a clock 10 min ahead → 400 timestamp_expired).
 *
 * Counter-probe: another refusal keeps the general sentence.
 */
async function toLevelChoice(page: Page, answer: { status: number; error: string }) {
  await page.route('**/fsk/self-set', (route) =>
    route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify({ error: answer.error }) }));
  await page.goto('/');
  await expect(page.getByText('Willkommen bei Aregoland')).toBeVisible({ timeout: 30_000 });
  await page.getByText('Ich habe die Datenschutzerkl').click();
  await page.getByRole('button', { name: 'Weiter' }).click();
  await page.getByText('Neues Konto anlegen').first().click();
  await expect(page.getByRole('heading', { name: 'Was willst du ausprobieren?' })).toBeVisible({ timeout: 25_000 });
  await page.getByRole('radio', { name: /Ab 18/ }).click();
  await page.getByRole('button', { name: 'Weiter', exact: true }).click();
}

test('a refused stamp names date and time', async ({ page }) => {
  await toLevelChoice(page, { status: 400, error: 'timestamp_expired' });
  await expect(page.getByText(/Datum oder Uhrzeit dieses Geräts gehen falsch/)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Ohne Änderung weiter' })).toBeVisible();
});

test('counter-probe: another refusal keeps the general sentence', async ({ page }) => {
  await toLevelChoice(page, { status: 400, error: 'fsk_level_invalid' });
  await expect(page.getByText('Das hat gerade nicht geklappt. Deine Stufe ist unverändert.')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/Datum oder Uhrzeit dieses Geräts/)).toHaveCount(0);
});
