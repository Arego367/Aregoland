import { test, expect, type Page } from '@playwright/test';

/**
 * Tagebuch-Schreibfeld, Audit 2951:
 *
 * - 2951b: after a reload the composer comes back with mood and photo, not only
 *   with the text — and saving an edited entry then keeps its photo.
 * - 2951c: deleting an entry in the reading view leaves a different open draft
 *   alone; „Bearbeiten" in the reading view asks before it replaces an unsaved
 *   draft.
 */

const QUICK = '[aria-label="Neuen Tagebuch-Eintrag schreiben"]';
const AREA = '[aria-label="Dein Tagebuch-Eintrag"]';
const PHOTO_INPUT = 'input[type="file"][accept="image/*"]';
const COMPOSER_PHOTO = 'img[alt="Foto am Tagebuch-Eintrag"]';
// 1×1 PNG — enough for the photo compression to decode.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

async function openDiary(page: Page, setUp = true): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(
    () => !!localStorage.getItem('aregoland_identity') && !!localStorage.getItem('aregoland_fsk'),
    null,
    { timeout: 20_000 },
  );
  if (setUp) {
    await page.evaluate(() => {
      localStorage.setItem('aregoland_fsk', JSON.stringify({
        level: 18, verified: true, verifiedAt: new Date().toISOString(),
        method: 'eudi', eudiHash: 'diary-2951',
      }));
    });
    await page.reload();
  }
  await page.waitForSelector('[data-testid="dashboard-tile-diary"]', { timeout: 15_000 });
  await page.click('[data-testid="dashboard-tile-diary"]');
  await page.waitForSelector(`${QUICK}, ${AREA}`, { timeout: 15_000 });
}

async function reopen(page: Page): Promise<void> {
  // Give the draft its write window (400 ms) before the page goes.
  await page.waitForTimeout(700);
  await page.reload();
  // The app comes back on the screen it was on — the diary — or on the dashboard.
  // The dashboard can flash up first while the app restores the diary, so the
  // tile is only clicked when the diary did not come by itself.
  const tile = '[data-testid="dashboard-tile-diary"]';
  const diary = await page.waitForSelector(`${QUICK}, ${AREA}`, { timeout: 8_000 }).catch(() => null);
  if (!diary) {
    await page.click(tile, { timeout: 10_000 });
    await page.waitForSelector(`${QUICK}, ${AREA}`, { timeout: 15_000 });
  }
}

async function writeEntry(page: Page, text: string): Promise<void> {
  await page.click(QUICK);
  await page.fill(AREA, text);
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.locator(AREA)).toHaveCount(0);
}

test('2951b: a new draft comes back with mood and photo after a reload', async ({ page }) => {
  await openDiary(page);
  await page.click(QUICK);
  await page.fill(AREA, 'Mit Foto.');
  await page.getByRole('button', { name: 'Gut', exact: true }).click();
  await page.setInputFiles(PHOTO_INPUT, { name: 'p.png', mimeType: 'image/png', buffer: PNG });
  await expect(page.locator(COMPOSER_PHOTO)).toHaveCount(1);

  await reopen(page);
  await expect(page.locator(AREA)).toHaveValue('Mit Foto.');
  await expect(page.getByRole('button', { name: 'Gut', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator(COMPOSER_PHOTO)).toHaveCount(1);
});

test('2951b: an edited entry keeps its photo through a reload and the save', async ({ page }) => {
  await openDiary(page);
  await page.click(QUICK);
  await page.fill(AREA, 'Eintrag mit Bild.');
  await page.setInputFiles(PHOTO_INPUT, { name: 'p.png', mimeType: 'image/png', buffer: PNG });
  await expect(page.locator(COMPOSER_PHOTO)).toHaveCount(1);
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.locator(AREA)).toHaveCount(0);

  await page.locator('[aria-label^="Eintrag von"]').first().click();
  await page.getByRole('button', { name: 'Bearbeiten', exact: true }).click();
  await page.fill(AREA, 'Eintrag mit Bild, geändert.');

  await reopen(page);
  await expect(page.locator(AREA)).toHaveValue('Eintrag mit Bild, geändert.');
  await expect(page.locator(COMPOSER_PHOTO)).toHaveCount(1);
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.locator(AREA)).toHaveCount(0);

  const photos = await page.evaluate(() =>
    (JSON.parse(localStorage.getItem('aregoland_diary_entries') ?? '[]') as { photos: string[] }[]).map((e) => e.photos.length));
  expect(photos).toEqual([1]);
});

test('2951c: deleting another entry in the reader leaves the open draft alone', async ({ page }) => {
  await openDiary(page);
  await writeEntry(page, 'Wird gelöscht.');

  await page.click(QUICK);
  await page.fill(AREA, 'Mein Entwurf.');
  await page.locator('[aria-label^="Eintrag von"]').first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Löschen', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Löschen', exact: true }).click();
  // Löschen fragt zweimal (0.1.8, 3276).
  await page.getByRole('alertdialog').getByRole('button', { name: 'Ja, löschen', exact: true }).click();

  await expect(page.locator('[aria-label^="Eintrag von"]')).toHaveCount(0);
  await expect(page.locator(AREA)).toHaveValue('Mein Entwurf.');
});

test('2951c: „Bearbeiten" asks before it replaces an unsaved draft', async ({ page }) => {
  await openDiary(page);
  await writeEntry(page, 'Schon gespeichert.');

  await page.click(QUICK);
  await page.fill(AREA, 'Noch nicht gespeichert.');
  await page.locator('[aria-label^="Eintrag von"]').first().click();
  await page.getByRole('button', { name: 'Bearbeiten', exact: true }).click();

  const ask = page.getByRole('alertdialog');
  await expect(ask).toContainText('Offenen Eintrag verwerfen?');
  await ask.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await expect(page.locator(AREA)).toHaveValue('Noch nicht gespeichert.');

  await page.locator('[aria-label^="Eintrag von"]').first().click();
  await page.getByRole('button', { name: 'Bearbeiten', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Verwerfen und bearbeiten', exact: true }).click();
  await expect(page.locator(AREA)).toHaveValue('Schon gespeichert.');
});

test('2951q: „Ort hinzufügen" gives a name field without asking for the position', async ({ page }) => {
  await openDiary(page);
  await page.evaluate(() => {
    (window as unknown as { __geoAsked: boolean }).__geoAsked = false;
    const geo = navigator.geolocation;
    geo.getCurrentPosition = () => { (window as unknown as { __geoAsked: boolean }).__geoAsked = true; };
  });
  await page.click(QUICK);
  await page.getByRole('button', { name: 'Ort hinzufügen', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Name des Ortes' })).toHaveValue('Mein Standort');
  expect(await page.evaluate(() => (window as unknown as { __geoAsked: boolean }).__geoAsked)).toBe(false);
});
