/**
 * A moment whose video waits, in the real screen (1490af, card 11.9).
 *
 * The smoke `moment-media-receive.smoke.mjs` holds the bound and the store;
 * this run holds what the person sees: the tile carries the size instead of a
 * picture, the full view says what waits and why, „Video laden" turns into
 * the sentence of what happens next — and on mobile data the yes is asked
 * once more before anything is requested.
 *
 * Runs as:  npx playwright test tests/moment-media-waiting.spec.ts
 */
import { test, expect, type Page } from '@playwright/test';

async function oeffne(page: Page, lage: 'size' | 'cellular', cellular: boolean): Promise<void> {
  await page.goto('/');
  await page.evaluate(async ({ l, cell }) => {
    Object.defineProperty(navigator, 'connection', { configurable: true, value: { type: cell ? 'cellular' : 'wifi' } });
    const m = await import('/tests/moment-media-waiting.mount.ts');
    await (m as never as { mount: (s: string) => Promise<void> }).mount(l);
  }, { l: lage, cell: cellular });
  const host = page.locator('#tmp-1490af');
  await host.getByRole('button', { name: /Kegelclub/ }).first().click();
}

test('a waiting moment video: size on the tile, the yes in the full view', async ({ page }) => {
  await oeffne(page, 'size', false);
  const tile = page.getByRole('button', { name: 'Beitrag von Ben öffnen' });
  await expect(tile).toContainText('300 MB');
  await expect(tile).toContainText('Alle neune, in Zeitlupe.');
  await tile.click();
  await expect(page.getByText('Alle neune, in Zeitlupe.').last()).toBeVisible();
  await expect(page.getByText('Video, 300 MB')).toBeVisible();
  await expect(page.getByText('Größer, als dieses Gerät von selbst lädt.')).toBeVisible();
  await page.getByRole('button', { name: 'Video laden' }).click();
  await expect(page.getByText('Angefragt. Es kommt, sobald das Gerät erreichbar ist, das es geschickt hat.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Video laden' })).toHaveCount(0);
  const asked = await page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_moments') ?? '[]')[0]?.mediaWaiting?.asked === true);
  expect(asked).toBe(true);
});

test('on mobile data the yes is asked once more', async ({ page }) => {
  await oeffne(page, 'cellular', true);
  await page.getByRole('button', { name: 'Beitrag von Ben öffnen' }).click();
  await expect(page.getByText('Nicht geladen, weil du mit mobilen Daten verbunden bist.')).toBeVisible();
  await page.getByRole('button', { name: 'Video laden' }).click();
  await expect(page.getByText('Über mobile Daten laden?')).toBeVisible();
  await expect(page.getByText('Du bist mit mobilen Daten verbunden. Das sind 12 MB von deinem Datenvolumen.')).toBeVisible();
  // Abbrechen asks nothing.
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(page.getByRole('button', { name: 'Video laden' })).toBeVisible();
  let asked = await page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_moments') ?? '[]')[0]?.mediaWaiting?.asked === true);
  expect(asked).toBe(false);
  await page.getByRole('button', { name: 'Video laden' }).click();
  await page.getByRole('button', { name: 'Laden', exact: true }).click();
  await expect(page.getByText('Angefragt. Es kommt, sobald das Gerät erreichbar ist, das es geschickt hat.')).toBeVisible();
  asked = await page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_moments') ?? '[]')[0]?.mediaWaiting?.asked === true);
  expect(asked).toBe(true);
});
