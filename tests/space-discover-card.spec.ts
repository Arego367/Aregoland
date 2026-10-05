/**
 * Die Trefferkarte in „Häuser entdecken" auf einem Handy-Schirm (1207).
 *
 * **Der Befund** (Aras' Bildschirmfoto zu 1198): Die Karte war
 * zusammengedrückt. Die Knopf-Spalte rechts trug `shrink-0`, und `Button`
 * bringt `whitespace-nowrap` mit — der längste Text darin („Kalender-Abo
 * beenden") erzwang also seine volle Breite und nahm sie der Inhalts-Spalte
 * weg. Übrig blieben in diesem Prüfstand 61 px für 274 px Text: die FSK-Menge
 * stand mehrzeilig, „1 Mitglieder" ebenso, und der HAUS-NAME war bis auf
 * „Nach…" abgeschnitten. Der Name ist in einer
 * Suche das, wonach der Mensch schaut — die AL-H-ID darunter unterscheidet
 * zwar eindeutig, sagt aber nichts.
 *
 * Dazu zwei Sachen, die man nicht sieht: „1 Mitglieder" stand in der Mehrzahl,
 * und `Beitreten`/`Beigetreten`/`Angefragt` standen hartkodiert im Quelltext —
 * ein Text, der nicht im Sprach-System steht, bleibt in allen 27 Sprachen
 * deutsch, weil der Wartungs-Loop ihn gar nicht erreichen kann.
 *
 * Geprüft wird darum:
 *   1. Der Name steht vollständig da — nicht seitlich gekürzt und nicht unten
 *      abgeschnitten (der gemeldete Fehler).
 *   2. FSK-Menge und Mitgliederzahl stehen je auf EINER Zeile.
 *   3. Die Karte läuft nicht über den Schirm hinaus, und die Knöpfe halten
 *      ihre 44 px (**R5**).
 *   4. Ein Haus mit einem Mitglied sagt „1 Mitglied".
 *   5. Die Beschriftungen kommen wirklich aus dem Sprach-System — der Test
 *      tauscht sie vor dem Öffnen aus und erwartet den getauschten Text.
 *      Erreichbar sind hier `discoverJoin` und `discoverMembers`;
 *      `discoverJoined`/`discoverRequested` gehören zu Zuständen, die dieser
 *      Prüfstand nicht herstellt — „Angefragt" maß eine Spec nach dem Senden
 *      mit, die der Schnitt 2870a69d gelöscht hat.
 *
 * Gegenprobe, jede einzeln gemessen:
 *   * Karten-Rahmen zurück auf `flex items-center` ohne `flex-wrap`,
 *     Inhalts-Spalte zurück auf `min-w-0`, Name zurück auf `truncate` → 1 rot
 *     („seitlich gekürzt: 274 px Text in 61 px Platz" — genau der Befund).
 *   * Zusätzlich die Merkmal-Reihe zurück auf `flex … gap-2` ohne die beiden
 *     `whitespace-nowrap` → 2 rot (FSK-Schildchen 64 px hoch, also vierzeilig).
 *     Die beiden `whitespace-nowrap` ALLEIN zurückgedreht lässt 2 grün: in der
 *     entzerrten Karte ist die Spalte breit genug. Sie sind der Schutz für den
 *     engen Fall (größere Geräte-Schrift, 320-px-Schirm, mehr Schlagworte) —
 *     gemessen ist er nur zusammen mit der Enge.
 *   * `t('spaces.discoverMembers')` zurück auf `{zahl} Mitglieder` → 4 rot.
 *   * `t('spaces.discoverJoin')` wieder auf hartkodiert „Beitreten" → 5 rot.
 *
 * Test 3 hält beide Male: die alte Karte quetschte, sie ragte nicht heraus.
 * Er ist die Wache für den Umbau (ein Umbruch darf kein Tipp-Ziel kosten und
 * die Karte nicht aus dem Schirm schieben), nicht der Beleg für den Befund.
 */

import { test, expect, type Page } from '@playwright/test';

/**
 * Dasselbe Haus wie in `space-join-button.spec.ts` (Aras' Bildschirmfoto):
 * Menge {12,16,18}, EIN Mitglied, AL-H-1001C. Nur der Name ist ein längerer,
 * wie ihn ein echtes Haus trägt — an ihm zeigte sich der Fehler.
 */
const HAUS = {
  space_id: 'space-1207-test',
  name: 'Nachbarschaftshaus Sonnenblume',
  beschreibung: '',
  gruender_id: 'AC-FREMD-GRUENDER-1207',
  mitgliederzahl: 1,
  tags: [],
  fsk: 12,
  fsk_levels: [12, 16, 18],
  al_id: 'AL-H-1001C',
  join_identity: 'displayName',
  sprache: 'de',
};

/** Schmaler Handy-Schirm — der Fall, in dem die Karte zusammengedrückt war. */
const HANDY = { width: 360, height: 740 };

/**
 * FSK-12-Konto anlegen und die App hochfahren — Aufbau wie in
 * `space-join-button.spec.ts`, mit laufendem Kalender-Abo: nur dann steht der
 * breiteste Knopf („Kalender-Abo beenden") in der Karte, und der war die
 * Ursache. Ohne ihn misst der Test den harmlosen Fall.
 */
async function openApp(page: Page): Promise<string[]> {
  const fehler: string[] = [];
  page.on('pageerror', (e) => fehler.push(String(e)));

  await page.setViewportSize(HANDY);

  // Hinter der Test-Adresse steht nur Vite, kein Signaling-Server.
  await page.route('**/identity/id-taken*', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }),
  );
  await page.route('**/identity/revocation-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }),
  );
  await page.route('**/identity/suspension-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }),
  );
  await page.route('**/spaces?**', (r) =>
    r.fulfill({ contentType: 'application/json', body: JSON.stringify({ spaces: [HAUS] }) }),
  );
  // Ohne diese Attrappe kommt das Abo nie zustande (`internalSubscribe` bricht
  // bei einer nicht-ok-Antwort ab) — und dann stünde in der Karte der KÜRZERE
  // Knopf „Kalender abonnieren". Gemessen werden soll aber der Fall aus dem
  // Bildschirmfoto: das laufende Abo mit „Kalender-Abo beenden", dem breitesten
  // Text dieser Spalte und damit der Ursache.
  await page.route('**/spaces/*/subscribe', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"sub_token":"tok-1207","events":[]}' }),
  );

  await page.goto('/');
  await page.evaluate(async () => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Aras Test');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 12, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' });
    const { subscribeToSpaceCalendar } = await import('/src/app/lib/calendar-subscriptions.ts');
    await subscribeToSpaceCalendar({ id: 'space-1207-test', name: 'Nachbarschaftshaus Sonnenblume', color: 'purple' });
  });
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-menschen"]', { state: 'visible' });
  return fehler;
}

/** Startseite → Haus → Menü → „Neues Haus" → „Häuser entdecken". */
async function openDiscover(page: Page): Promise<void> {
  await page.getByTestId('dashboard-tile-community').click();
  await page.getByRole('button', { name: 'Menü' }).click();
  await page.getByRole('menuitem', { name: 'Neues Haus' }).click();
  await page.getByRole('button', { name: /Häuser entdecken/i }).click();
}

/** Die Karte um den Haus-Namen herum. */
function karte(page: Page) {
  return page.locator('div.rounded-2xl').filter({ hasText: 'AL-H-1001C' }).last();
}

test.describe('Trefferkarte in „Häuser entdecken" (1207)', () => {
  test('der Haus-Name steht vollständig da', async ({ page }) => {
    const fehler = await openApp(page);
    await openDiscover(page);

    const name = page.getByText(HAUS.name, { exact: true });
    await expect(name).toBeVisible();

    // Beide Arten, wie ein Name verschwindet: seitlich gekürzt (`truncate`,
    // der gemeldete Fall) und unten abgeschnitten (mehr als zwei Zeilen).
    const mass = await name.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }));
    expect(
      mass.scrollWidth,
      `seitlich gekürzt: ${mass.scrollWidth} px Text in ${mass.clientWidth} px Platz`,
    ).toBeLessThanOrEqual(mass.clientWidth + 1);
    expect(
      mass.scrollHeight,
      `unten abgeschnitten: ${mass.scrollHeight} px Text in ${mass.clientHeight} px Platz`,
    ).toBeLessThanOrEqual(mass.clientHeight + 1);

    expect(fehler, 'kein Fehler in der Konsole').toEqual([]);
  });

  test('FSK-Menge und Mitgliederzahl stehen je auf einer Zeile', async ({ page }) => {
    await openApp(page);
    await openDiscover(page);

    // Eine Zeile bei 10 px Schrift misst ~16 px hoch; dreizeilig waren es ~40.
    // 24 px trennt die beiden Fälle mit Luft nach beiden Seiten.
    const fsk = karte(page).getByText(/^FSK 12, 16, 18$/);
    const fskBox = await fsk.boundingBox();
    expect(fskBox, 'die FSK-Menge muss messbar sein').not.toBeNull();
    expect(fskBox!.height, `mehrzeilig: ${fskBox!.height} px`).toBeLessThan(24);

    const zahl = karte(page).getByText(/^1 Mitglied$/);
    const zahlBox = await zahl.boundingBox();
    expect(zahlBox, 'die Mitgliederzahl muss messbar sein').not.toBeNull();
    expect(zahlBox!.height, `mehrzeilig: ${zahlBox!.height} px`).toBeLessThan(24);
  });

  test('die Karte bleibt im Schirm, die Knöpfe halten ihre 44 px', async ({ page }) => {
    await openApp(page);
    await openDiscover(page);

    const box = await karte(page).boundingBox();
    expect(box, 'die Karte muss messbar sein').not.toBeNull();
    expect(box!.x, 'die Karte beginnt links vom Schirm').toBeGreaterThanOrEqual(0);
    expect(
      box!.x + box!.width,
      `die Karte ragt ${Math.round(box!.x + box!.width - HANDY.width)} px über den Schirm`,
    ).toBeLessThanOrEqual(HANDY.width);

    // Der Umbruch darf kein Tipp-Ziel kosten (**R5**).
    for (const name of ['Beitreten', 'Kalender-Abo beenden']) {
      const knopf = page.getByRole('button', { name, exact: true });
      const kBox = await knopf.boundingBox();
      expect(kBox, `„${name}" muss messbar sein`).not.toBeNull();
      expect(kBox!.height, `„${name}" ist ${kBox!.height} px hoch`).toBeGreaterThanOrEqual(44);
      expect(kBox!.width, `„${name}" ist ${kBox!.width} px breit`).toBeGreaterThanOrEqual(44);
    }
  });

  test('ein Haus mit einem Mitglied sagt „1 Mitglied"', async ({ page }) => {
    await openApp(page);
    await openDiscover(page);

    await expect(karte(page).getByText(/^1 Mitglied$/)).toBeVisible();
    await expect(
      karte(page).getByText('1 Mitglieder'),
      'die Mehrzahl bei genau einem Mitglied',
    ).toHaveCount(0);
  });

  test('die Beschriftungen kommen aus dem Sprach-System', async ({ page }) => {
    await openApp(page);

    // Vor dem Öffnen austauschen: die Ansicht baut sich danach erst auf, der
    // erste Aufbau liest also schon den getauschten Text. Ein hartkodiertes
    // „Beitreten" im Quelltext ließe sich davon nicht beeindrucken.
    await page.evaluate(async () => {
      const i18n = (await import('/src/i18n/i18n.ts')).default;
      i18n.addResourceBundle(
        'de',
        { spaces: { discoverJoin: 'PRUEFTEXT-BEITRETEN', discoverMembers_one: 'PRUEFTEXT-EIN-MITGLIED' } },
        true,
      );
    });

    await openDiscover(page);

    await expect(page.getByRole('button', { name: 'PRUEFTEXT-BEITRETEN', exact: true })).toBeVisible();
    await expect(karte(page).getByText('PRUEFTEXT-EIN-MITGLIED')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Beitreten', exact: true }),
      'der alte, hartkodierte Text darf nicht mehr auftauchen',
    ).toHaveCount(0);
  });
});
