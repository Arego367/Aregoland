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

async function oeffne(page: Page, lage: 'size' | 'cellular' | 'small' | 'smallVideo' | 'inCloud', cellular: boolean): Promise<void> {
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

test('1490be: the small version of a photo, and „Original nachfragen“', async ({ page }) => {
  await oeffne(page, 'small', false);
  await page.getByRole('button', { name: 'Beitrag von Ben öffnen' }).click();
  const img = page.getByRole('img', { name: /Foto von Ben/ });
  await expect(img).toBeVisible();
  await expect(page.getByText('Kleine Fassung', { exact: true })).toBeVisible();
  await expect(page.getByText('Hier liegt die kleine Fassung. Das Original hat, wer es geschickt hat.')).toBeVisible();
  await page.getByRole('button', { name: 'Original nachfragen' }).click();
  await expect(page.getByText('Angefragt. Es kommt, sobald das Gerät erreichbar ist, das es geschickt hat.')).toBeVisible();
  await expect(img).toBeVisible();
});

test('1490be: „Bleibt klein“ asks before, and only the small version is kept', async ({ page }) => {
  await oeffne(page, 'size', false);
  const host = page.locator('#tmp-1490af');
  await host.getByRole('button', { name: 'Moment teilen' }).click();
  // A real photo: the small version is made in this browser.
  const png = await page.evaluate(() => {
    const cv = document.createElement('canvas'); cv.width = 1600; cv.height = 1200;
    const cx = cv.getContext('2d')!; cx.fillStyle = '#36c'; cx.fillRect(0, 0, 1600, 1200);
    return cv.toDataURL('image/png').split(',')[1];
  });
  await page.locator('input[type="file"]').setInputFiles({ name: 'see.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await expect(page.getByText('Alle bekommen zuerst eine kleine Fassung. Das Original holt sich, wer es sehen will.')).toBeVisible();
  await page.getByRole('switch', { name: 'Bleibt klein' }).click();
  await expect(page.getByText('Original löschen?')).toBeVisible();
  await page.getByRole('button', { name: 'Original löschen' }).click();
  await page.getByRole('button', { name: 'Ja, original löschen' }).or(page.getByRole('button', { name: /^Ja,/ })).first().click();
  await expect(page.getByRole('switch', { name: 'Bleibt klein' })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: 'Teilen', exact: true }).click();
  await expect.poll(async () => page.evaluate(() => {
    const feed = JSON.parse(localStorage.getItem('aregoland_moments') ?? '[]');
    const mine = feed.find((m: { authorDeviceId: string; keepsSmall?: boolean }) => m.keepsSmall === true);
    return mine ? `${mine.mediaSmall === true}:${typeof mine.mediaId}` : 'none';
  })).toBe('true:string');
});

test('1490bd: a waiting video — blurred still, size on the tile, the transfer as a bar', async ({ page }) => {
  await oeffne(page, 'smallVideo', false);
  const tile = page.getByRole('button', { name: 'Beitrag von Ben öffnen' });
  await expect(tile).toContainText('300 MB');
  await tile.click();
  await expect(page.getByRole('img', { name: 'Standbild aus dem Video von Ben' })).toBeVisible();
  await expect(page.getByText('Video, 300 MB')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Video laden' })).toBeVisible();
  // The transfer state: the bytes come in — a bar with x of y, no button.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('aregoland-moment-media-progress', { detail: { momentId: 'moment-1490af', received: 50, total: 100 } })));
  await expect(page.getByText('Wird übertragen: 150 MB von 300 MB')).toBeVisible();
  await expect(page.getByRole('progressbar')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Video laden' })).toHaveCount(0);
});

test('1490bf: with the default from Einstellungen › Kreis, „Bleibt klein“ stands on — no question', async ({ page }) => {
  await oeffne(page, 'size', false);
  await page.evaluate(() => localStorage.setItem('aregoland_moments_keep_small_default', '1'));
  const host = page.locator('#tmp-1490af');
  await host.getByRole('button', { name: 'Moment teilen' }).click();
  const png = await page.evaluate(() => {
    const cv = document.createElement('canvas'); cv.width = 400; cv.height = 300;
    const cx = cv.getContext('2d')!; cx.fillStyle = '#3a3'; cx.fillRect(0, 0, 400, 300);
    return cv.toDataURL('image/png').split(',')[1];
  });
  await page.locator('input[type="file"]').setInputFiles({ name: 'wiese.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await expect(page.getByRole('switch', { name: 'Bleibt klein' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText('Original löschen?')).toHaveCount(0);
});

test('1490bq: the original lies in the own cloud — the small version, „Original laden“', async ({ page }) => {
  await oeffne(page, 'inCloud', false);
  await page.getByRole('button', { name: 'Beitrag von Ben öffnen' }).click();
  const img = page.getByRole('img', { name: /Foto von Ben/ });
  await expect(img).toBeVisible();
  await expect(page.getByText('Das Original liegt in deiner Wolke. Hier ist die kleine Fassung.')).toBeVisible();
  // This device has no cloud set up: the line says so, the small version stays.
  await page.getByRole('button', { name: 'Original laden' }).click();
  await expect(page.getByText('Deine Wolke ist gerade nicht erreichbar. Hier bleibt die kleine Fassung.')).toBeVisible();
  await expect(img).toBeVisible();
});
