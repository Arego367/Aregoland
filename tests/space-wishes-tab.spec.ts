import { test, expect, type Page } from '@playwright/test';
import { waitForAppCss } from './stable-box';

/**
 * Wünsche, member side (2702, sheet In-Bau/Wuensche-App-2702.html, card 6.135)
 * — at the REALLY rendered tab over seeded records:
 *   - list A: active wishes only (Abgelehnt out until „Abgelehnte zeigen“),
 *     counts in the Ja/Nein pair, the own vote pressed, a second tap takes it back;
 *   - the wish: „Unsere Antwort“ with status and reason, the sub-point, the
 *     hidden comment as „Ausgeblendet — Beleidigung“, no „Bearbeiten“;
 *   - „Wunsch schreiben“: „Gibt es das schon?“ from three letters, the
 *     no-change sentence above „Senden“;
 *   - a running lock: the notice stands where „Wunsch schreiben“ was, the
 *     pairs are text lines, nothing pressable.
 */
const MODUL = '/tests/space-wishes-tab.mount.ts';

async function mount(page: Page, seed: { locked?: boolean } = {}): Promise<string> {
  await page.goto('/');
  const me = await page.evaluate(async ({ modul, seed }) => {
    const m = await import(/* @vite-ignore */ modul);
    return m.mountWishesTab(seed);
  }, { modul: MODUL, seed });
  await waitForAppCss(page);
  return me;
}

const host = (page: Page) => page.locator('#wishes-host');

test('list, vote and take back', async ({ page }) => {
  const me = await mount(page);
  const h = host(page);
  await expect(h.getByText('Zweites Training am Donnerstag für die U12')).toBeVisible();
  await expect(h.getByText('Vereinstrikots in Grün statt Blau')).toBeVisible();
  await expect(h.getByText('Sommerfest wieder am See')).toHaveCount(0);
  await h.getByRole('switch', { name: 'Abgelehnte zeigen' }).click();
  await expect(h.getByText('Sommerfest wieder am See')).toBeVisible();

  const pair = h.getByRole('group', { name: /Abstimmen: Vereinstrikots/ });
  const ja = pair.getByRole('button', { name: /^Ja/ });
  await expect(ja).toHaveAttribute('aria-pressed', 'false');
  await expect(ja).toContainText('1');
  await ja.click();
  await expect(ja).toHaveAttribute('aria-pressed', 'true');
  await expect(ja).toContainText('2');
  expect(await page.evaluate(async ({ modul, me }) => (await import(/* @vite-ignore */ modul)).ownBallot(me), { modul: MODUL, me })).toEqual({ w2: 'ja' });
  await ja.click();
  await expect(ja).toHaveAttribute('aria-pressed', 'false');
  await expect(ja).toContainText('1');
  const box = await ja.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
});

test('the wish with our answer, sub-point and hidden comment', async ({ page }) => {
  await mount(page);
  const h = host(page);
  await h.getByText('Zweites Training am Donnerstag für die U12').click();
  const answer = h.getByRole('region', { name: 'Unsere Antwort' });
  await expect(answer).toContainText('Geplant');
  await expect(answer).toContainText('Ab November, die Halle ist frei.');
  await expect(answer).toContainText('Sandra');
  await expect(h.getByText('Von 17 bis 18:30 Uhr')).toBeVisible();
  await expect(h.getByText('Halle ist donnerstags frei.')).toBeVisible();
  await expect(h.getByText('Ausgeblendet — Beleidigung')).toBeVisible();
  await expect(h.getByText('Ihr Spinner')).toHaveCount(0);
  await expect(h.getByText(/Bearbeiten|Löschen/)).toHaveCount(0);
});

test('write: „Gibt es das schon?“ and the no-change sentence', async ({ page }) => {
  await mount(page);
  await host(page).getByRole('button', { name: 'Wunsch schreiben' }).click();
  const sheet = page.getByRole('dialog', { name: 'Wunsch schreiben' });
  await sheet.getByLabel('Dein Wunsch').fill('Tr');
  await expect(sheet.getByText('Gibt es das schon?')).toHaveCount(0);
  await sheet.getByLabel('Dein Wunsch').fill('Training');
  await expect(sheet.getByText('Gibt es das schon?')).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Dort abstimmen' })).toBeVisible();
  await expect(sheet.getByText('Nach dem Senden kann niemand den Wunsch mehr ändern — auch du nicht.')).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Senden' })).toBeDisabled();
});

test('a running lock stands where writing is', async ({ page }) => {
  await mount(page, { locked: true });
  const h = host(page);
  await expect(h.getByText(/Du kannst bis .* keine Wünsche schreiben/)).toBeVisible();
  await expect(h.getByRole('button', { name: 'Wunsch schreiben' })).toHaveCount(0);
  await expect(h.getByRole('button', { name: /^Ja/ })).toHaveCount(0);
  await expect(h.getByText(/Ja 2 · Nein 0/).first()).toBeVisible();
});
