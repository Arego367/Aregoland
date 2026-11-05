import { test, expect, type Page } from '@playwright/test';
import { waitForAppCss } from './stable-box';

/**
 * Wünsche, member side (2702, sheet In-Bau/Wuensche-App-2702.html, card 6.135)
 * — at the REALLY rendered tab over seeded records:
 *   - list A: active wishes only (Abgelehnt out until „Abgelehnte zeigen“),
 *     Ja · Egal · Nein buttons, the counts in the bar under them (2702ec), the own
 *     vote pressed, a second tap takes it back, „Noch keine Stimmen“;
 *   - the wish: „Unsere Antwort“ with status and reason, the sub-point, the
 *     hidden comment as „Ausgeblendet — Beleidigung“, no „Bearbeiten“;
 *   - „Wunsch schreiben“: „Gibt es das schon?“ from three letters, the
 *     no-change sentence above „Senden“;
 *   - a running lock: the notice stands where „Wunsch schreiben“ was, the
 *     buttons are left out, the bar stays, „Deine Stimme: …“ under it.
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
  await expect(h.getByText('Zweites Training am Donnerstag für die U12', { exact: true })).toBeVisible();
  await expect(h.getByText('Vereinstrikots in Grün statt Blau', { exact: true })).toBeVisible();
  await expect(h.getByText('Sommerfest wieder am See', { exact: true })).toHaveCount(0);
  await h.getByRole('switch', { name: 'Abgelehnte zeigen' }).click();
  await expect(h.getByText('Sommerfest wieder am See', { exact: true })).toBeVisible();
  await expect(h.getByText('Noch keine Stimmen')).toBeVisible();

  const pair = h.getByRole('group', { name: /Abstimmen: Vereinstrikots/ });
  const ja = pair.getByRole('button', { name: /^Ja/ });
  await expect(ja).toHaveAttribute('aria-pressed', 'false');
  await expect(h.getByRole('img', { name: 'Ja 1, Egal 0, Nein 1' })).toBeVisible();
  await ja.click();
  await expect(ja).toHaveAttribute('aria-pressed', 'true');
  await expect(h.getByRole('img', { name: 'Ja 2, Egal 0, Nein 1' })).toBeVisible();
  expect(await page.evaluate(async ({ modul, me }) => (await import(/* @vite-ignore */ modul)).ownBallot(me), { modul: MODUL, me })).toEqual({ w2: 'ja' });
  await ja.click();
  await expect(ja).toHaveAttribute('aria-pressed', 'false');
  const box = await ja.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);

  // 2702ec: three buttons Ja · Egal · Nein, no count inside; the counts stand in the bar.
  await expect(pair.getByRole('button')).toHaveText(['✓Ja', '○Egal', '✕Nein']);
  const egal = pair.getByRole('button', { name: 'Egal' });
  await egal.click();
  await expect(egal).toHaveAttribute('aria-pressed', 'true');
  await expect(h.getByRole('img', { name: 'Ja 1, Egal 1, Nein 1' })).toBeVisible();
  expect(await page.evaluate(async ({ modul, me }) => (await import(/* @vite-ignore */ modul)).ownBallot(me), { modul: MODUL, me })).toEqual({ w2: 'egal' });
});

test('the wish with our answer, sub-point and hidden comment', async ({ page }) => {
  await mount(page);
  const h = host(page);
  await h.getByText('Zweites Training am Donnerstag für die U12').click();
  const answer = h.getByRole('region', { name: 'Unsere Antwort' });
  await expect(answer).toContainText('Geplant');
  await expect(answer).toContainText('Ab November, die Halle ist frei.');
  await expect(answer).toContainText('Sandra');
  await expect(h.getByText('Von 17 bis 18:30 Uhr', { exact: true })).toBeVisible();
  await expect(h.getByText('Halle ist donnerstags frei.', { exact: true })).toBeVisible();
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
  await expect(h.getByRole('img', { name: 'Ja 2, Egal 0, Nein 0' }).first()).toBeVisible();
  await expect(h.getByText('Deine Stimme: Egal')).toBeVisible();
});

/**
 * The moderator's side (sheet In-Bau/Wuensche-Hausbesitzer-2702.html): the tab
 * bar, the same vote buttons in the list as every member (2702ct), „Antwort ändern“, „Auswählen“
 * for several sub-points, hiding with a reason and showing again, the report
 * with its preview and „Verstoß“, and the person under „Sperren“.
 */
test('moderator: answer, choose, hide, decide, lock', async ({ page }) => {
  await mount(page, { founder: true });
  const h = host(page);
  await expect(h.getByRole('tab', { name: 'Wünsche' })).toBeVisible();
  await expect(h.getByRole('tab', { name: 'Meldungen 1' })).toBeVisible();
  const modJa = h.getByRole('group', { name: /Abstimmen: Vereinstrikots/ }).getByRole('button', { name: /^Ja/ });
  await expect(modJa).toBeEnabled();
  await modJa.click();
  await expect(modJa).toHaveAttribute('aria-pressed', 'true');
  await expect(h.getByText('gemeldet')).toHaveCount(0);

  await h.getByText('Zweites Training am Donnerstag für die U12').click();
  await h.getByRole('button', { name: 'Antwort ändern' }).click();
  const answer = page.getByRole('dialog', { name: 'Antworten' });
  await expect(answer.getByLabel('Begründung')).toHaveValue('Ab November, die Halle ist frei.');
  await expect(answer.getByText(/Geht an 2 Personen/)).toBeVisible();
  await answer.getByLabel('Begründung').fill('');
  await expect(answer.getByRole('button', { name: 'Antwort senden' })).toBeDisabled();
  await answer.getByRole('radio', { name: 'Gebaut' }).click();
  await answer.getByLabel('Begründung').fill('Läuft seit heute.');
  await answer.getByRole('button', { name: 'Antwort senden' }).click();
  await expect(h.getByRole('region', { name: 'Unsere Antwort' })).toContainText('Läuft seit heute.');

  await h.getByRole('button', { name: 'Auswählen' }).click();
  await h.getByText('Von 17 bis 18:30 Uhr').click();
  await h.getByRole('button', { name: '1 gewählt → Antworten' }).click();
  const many = page.getByRole('dialog', { name: 'Antworten' });
  await many.getByRole('radio', { name: 'Angenommen' }).click();
  await many.getByLabel('Begründung').fill('Erst diese Zeit.');
  await many.getByRole('button', { name: 'Antwort senden' }).click();
  await expect(h.getByText('Erst diese Zeit.')).toBeVisible();

  await h.getByRole('button', { name: 'Mehr zu „Halle ist donnerstags frei.“' }).click();
  await page.getByRole('menuitem', { name: 'Ausblenden' }).click();
  const hide = page.getByRole('dialog', { name: 'Ausblenden' });
  await hide.getByRole('radio', { name: 'Spam' }).click();
  await hide.getByRole('button', { name: 'Ausblenden' }).click();
  await expect(h.getByText('Ausgeblendet — Spam')).toBeVisible();
  await h.getByRole('button', { name: 'Mehr zu „Ihr Spinner“' }).click();
  await page.getByRole('menuitem', { name: 'Wieder zeigen' }).click();
  await expect(h.getByText('Ausgeblendet — Beleidigung')).toHaveCount(0);

  await h.getByRole('tab', { name: 'Meldungen 1' }).click();
  await h.getByText('Du Idiot').click();
  await expect(h.getByText('Gemeldet von: Anna')).toBeVisible();
  await expect(h.getByText(/Bei „Verstoß“: \+2 → dann 2 Punkte → Sperre 1 Tag bis/)).toBeVisible();
  await h.getByRole('button', { name: 'Verstoß: Beleidigung +2' }).click();
  await expect(h.getByText(/· entschieden/)).toBeVisible();

  await h.getByRole('tab', { name: 'Sperren' }).click();
  const ben = h.getByRole('region', { name: 'Ben' });
  await expect(ben).toContainText('2 Punkte');
  await expect(ben.getByText(/Gesperrt bis/)).toBeVisible();
  await ben.getByRole('button', { name: 'Sperre aufheben' }).click();
  await expect(ben.getByRole('button', { name: 'Sperre geben' })).toBeVisible();
  await ben.getByRole('button', { name: 'Zurücknehmen' }).click();
  await expect(h.getByText('Niemand hat Punkte oder eine Sperre.')).toBeVisible();
});
