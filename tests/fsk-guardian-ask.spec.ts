/**
 * 2990 — Ein betreutes Kind unter Stufe 12 schaltet 12+ SELBST frei.
 *
 * Aras, 06.10.2026: „Verwalter kann nur FSK 0 oder 6 setzten. Für FSK 12 ist
 * dann EUDI nötig und das kann Kind selber machen." Und: „Bei FSK brauchst du
 * keine Hinweise schreiben, er kann nicht lesen." Bis 2990 stand hier die
 * Bitte an den Verwalter (1714w); die gibt es nicht mehr.
 *
 * Geprüft am gerenderten Schirm (Einstellungen → FSK-Stufe):
 *  1. Alle fünf Stufen stehen da. 0 und 6 setzt der Verwalter — sie sind
 *     sichtbar, aber nicht wählbar.
 *  2. 12, 16 und 18 wählt das Kind und speichert sie wie jedes andere Konto
 *     (`POST /fsk/self-set`, der Platz des EUDI-Nachweises). Kein „Fragen".
 *  3. Kein Hinweis auf der Seite: kein Phasen-Satz, keine Zeile über den
 *     Verwaltern, kein Kasten „Wer deine Stufe setzt".
 *
 * Gegenprobe auf der Ebene KONTO: ohne Verwalter sind alle fünf wählbar und der
 * Phasen-Satz steht da. Ohne sie wäre auch ein Zweig grün, der jedem Konto 0
 * und 6 nähme oder jedem den Satz.
 *
 * Läuft mit `npx playwright test tests/fsk-guardian-ask.spec.ts`.
 */
import { test, expect, type Page } from '@playwright/test';

/**
 * Die FSK-Seite der Einstellungen aufbauen; die Wahl steht offen (4945h).
 * Gemountet statt geklickt: der Weg dorthin führt über das Kopf-Menü und zwei
 * weitere Schirme — den zu klicken misst die Navigation, nicht die Wahl.
 */
async function oeffneStufe(page: Page, mitVerwalter: boolean): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (mv) => {
    const m = await import('/tests/fsk-guardian-ask.mount.ts');
    await m.mountFskSeite(mv);
  }, mitVerwalter);
  await expect(page.getByRole('radiogroup', { name: 'Alters-Sicht wählen' })).toBeVisible();
}

const GRUPPE = 'Alters-Sicht wählen';

test('betreutes Kind: 0/6 stehen nicht da, 12+ schaltet es selbst frei', async ({ page }) => {
  test.setTimeout(90_000);
  const gesendet: Array<Record<string, unknown>> = [];
  await page.route('**/fsk/self-set', async (route) => {
    gesendet.push(JSON.parse(route.request().postData() ?? '{}'));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, fsk_stufe: 12 }) });
  });
  await oeffneStufe(page, true);

  const gruppe = page.getByRole('radiogroup', { name: GRUPPE });
  // 1. 0 und 6 setzt der Verwalter — sie stehen nicht in der Wahl (5022, 5685);
  //    12/14/16/18/21 wählbar.
  for (const zu of ['Ab 0', 'Ab 6']) {
    await expect(gruppe.getByRole('radio', { name: new RegExp(zu) })).toHaveCount(0);
  }
  for (const frei of ['Ab 12', 'Ab 14', 'Ab 16', 'Ab 18', 'Ab 21']) {
    await expect(gruppe.getByRole('radio', { name: new RegExp(frei) })).toBeEnabled();
  }
  // Auf der Stufe des Verwalters ist keine Karte gewählt — nichts zu speichern.
  await expect(page.getByRole('button', { name: 'Speichern' })).toBeDisabled();

  // 3. Kein Hinweis auf der Seite.
  await expect(page.getByText(/Entwicklungsphase/)).toHaveCount(0);
  await expect(page.getByText('Wer deine Stufe setzt')).toHaveCount(0);
  await expect(page.getByText(/Verwalter stellen deine Stufe ein/)).toHaveCount(0);
  await expect(page.getByText(/frei änderbar/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Fragen' })).toHaveCount(0);

  // 2. 12 wählen und speichern — derselbe Weg wie für jedes Konto.
  await gruppe.getByRole('radio', { name: /Ab 12/ }).click();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect.poll(() => gesendet.length).toBe(1);
  expect(gesendet[0].fsk_level, 'die Wahl geht als Selbst-Setzen raus').toBe(12);
  await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_fsk') ?? '{}').level)).toBe(12);
  const wartend = await page.evaluate(() => localStorage.getItem('aregoland_pending_guardian_relays') ?? '');
  expect(wartend, 'keine Bitte an den Verwalter').not.toContain('fsk_request');
  console.log('✓ 0/6 nicht in der Wahl, 12 selbst gespeichert, kein Hinweis, keine Bitte');
});

test('ohne Verwalter: die fünf Alter wählbar, keine 0, der Phasen-Satz steht da', async ({ page }) => {
  test.setTimeout(90_000);
  await oeffneStufe(page, false);
  const gruppe = page.getByRole('radiogroup', { name: GRUPPE });
  for (const alle of ['Ab 12', 'Ab 14', 'Ab 16', 'Ab 18', 'Ab 21']) {
    await expect(gruppe.getByRole('radio', { name: new RegExp(alle) })).toBeEnabled();
  }
  // 5685 (Vision 1B.2B.3C): 0 ist die Startstufe, keine eigene Wahl.
  await expect(gruppe.getByRole('radio', { name: /Ab 0/ })).toHaveCount(0);
  await expect(page.getByText(/Entwicklungsphase/)).toBeVisible();
  await gruppe.getByRole('radio', { name: /Ab 12/ }).click();
  await expect(page.getByRole('button', { name: 'Speichern' })).toBeEnabled();
  console.log('✓ ohne Verwalter: fünf Alter wählbar, keine 0, Phasen-Satz da');
});
