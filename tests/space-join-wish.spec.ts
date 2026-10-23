/**
 * Die Bitte eines Kindes an seine Verwalter kommt wieder frei (1515).
 *
 * **Anlass.** `aregoland_child_space_join_wish` hatte weder Frist noch Rückweg.
 * Solange eine Bitte lag, stand an der Kachel in „Häuser entdecken" das
 * Abzeichen „Verwalter gefragt" ANSTELLE des Beitreten-Knopfes. Weggeräumt
 * wurde sie nur durch eine gültige Zustimmung, durch das Räumen des Hauses oder
 * beim Erreichen von FSK 12 — eine ABLEHNUNG schickt nichts zurück
 * (`handleRejectSpaceJoinRequest` löscht nur beim Verwalter). Antwortete
 * niemand, kam das Kind an diesem Haus nie mehr vorbei: kein Grund, kein Ausweg
 * (**P14**). Der Kommentar im Modul behauptete dabei ein Zurückziehen, das es
 * im Code gar nicht gab.
 *
 * **Kein Server-Abgleich möglich** (**S2**): Die Bitte hat keine Server-Seite,
 * sie reist verschlossen zwischen Kind- und Verwalter-Gerät. Der Grund muss also
 * aus dem kommen, was das Kind-Gerät selbst weiß — wann es zuletzt gefragt hat.
 *
 * Gemessen wird die Zusage aus dem Auftrag: **ein Kind sitzt nicht dauerhaft
 * fest.** Alle sieben Fälle laufen am ECHTEN Schirm, nicht am Quelltext:
 *   1. Frische Bitte → Abzeichen „Verwalter gefragt", kein Beitreten-Knopf.
 *      (Die Gegenrichtung: ohne sie wäre „zeig immer den Knopf" grün.)
 *   2. Zurückziehen → Beitreten ist wieder da. Der Eintrag BLEIBT im Speicher
 *      als `withdrawn` stehen — an ihm hängt der Empfangs-Riegel für eine
 *      vorauseilende Zusage (`hasSpaceJoinWish`, 6.7); ein Löschen ließe eine
 *      echte Zusage im selben Fenster endgültig unter den Tisch fallen.
 *   3. Eine zurückgezogene Bitte hält die Kachel auch nach einem Neustart nicht
 *      fest (der Zustand kommt aus dem Speicher, nicht aus der Sitzung).
 *   4. Bitte älter als die Frist → der Grund steht an der Kachel, der
 *      Beitreten-Knopf ist wieder erreichbar, und der Grund hängt per
 *      `aria-describedby` am Knopf (**R5**).
 *   5. Alt-Eintrag im Format vor 1515 (nackte Haus-Kennung) → derselbe Ausweg
 *      (**S15**: ein Umbau bringt den Weg für die alten Daten mit).
 *   6. Noch einmal fragen setzt die Uhr neu — sonst wäre der zweite Versuch im
 *      selben Augenblick wieder überfällig und der Ausweg eine Sackgasse.
 *   7. **R5** am Rückweg: 44 px Tipp-Ziel und eine Beschreibung, die das Haus
 *      nennt (in einer Trefferliste hört ein Screenreader sonst nur dreimal
 *      „Bitte zurückziehen"). Seit 2952cz per `aria-describedby`, nicht mehr
 *      per `aria-label`.
 *
 * **Gegenproben gemessen**, jede allein und gegen alle sieben Fälle gefahren —
 * die Zahlen sind gezählt, nicht geschätzt:
 *   - Frist weg (`spaceJoinWishState` endet nach der `withdrawn`-Prüfung auf
 *     `"waiting"`) → 3 rot (4, 5, 6).
 *   - `withdrawn` nicht mehr geachtet → 2 rot (2, 3).
 *   - `withdrawSpaceJoinWish` löscht statt zu markieren → 1 rot (2).
 *   - Die alte Frühkehr in `addSpaceJoinWish` zurück (`if (… some(…)) return`)
 *     → 1 rot (6).
 * Am heilen Stand: 7 von 7 grün, 4 Läufe in Folge (kein Flackern).
 *
 * Läuft bewusst NICHT im Deploy-Gate — wie seine beiden Nachbarn
 * (`space-join-guardian.spec.ts`, `space-join-button.spec.ts`). Der Riegel, der
 * hier wirklich schützt, liegt am Server und ist dort schon eingetragen
 * (`signaling-server/space-join-guardian.smoke.mjs`, Phase 1b); dieser Lauf
 * hält eine Bedien-Zusage fest (**P14**), deren Bruch niemandem etwas öffnet.
 * Der Eintrag ins Gate ist als eigener Schritt an 1515 vermerkt — die Gate-Datei
 * lag beim Bauen bei einem anderen Platz (1269).
 */

import { test, expect, type Page } from '@playwright/test';

/** Ein Haus, das ein FSK-6-Konto in der Suche sieht (Menge {0,6}). */
const HAUS = {
  space_id: 'space-1515-test',
  name: 'Haus mit Wartezeit',
  beschreibung: '',
  gruender_id: 'AC-FREMD-GRUENDER-1515',
  mitgliederzahl: 3,
  tags: [],
  fsk: 6,
  fsk_levels: [0, 6],
  al_id: 'AL-H-1515A',
  join_identity: 'displayName',
  sprache: 'de',
};

const WISH_KEY = 'aregoland_child_space_join_wish';
const TAG_MS = 24 * 60 * 60 * 1000;

/** Was in `aregoland_child_space_join_wish` liegen soll, bevor die App startet. */
type Bitte = 'keine' | 'frisch' | 'alt' | 'altformat' | 'zurueckgezogen';

async function openApp(page: Page, bitte: Bitte): Promise<string[]> {
  const fehler: string[] = [];
  page.on('pageerror', (e) => fehler.push(String(e)));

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
  await page.route('**/spaces/tags', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"tags":[]}' }),
  );
  // 1220 liest beim Betreten der Suche den eigenen Anfrage-Stand nach. Ohne
  // Attrappe läuft das in einen 404 — dann bliebe der Stand unberührt, aber die
  // Messung hinge an einem Zufall. Hier ist wirklich nichts offen.
  await page.route('**/join-requests/mine/**', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"space_ids":[],"responses":[]}' }),
  );

  await page.goto('/');
  await page.evaluate(async (s) => {
    const { createIdentity, setKindStatus } = await import('/src/app/auth/identity.ts');
    await createIdentity('Kind Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    // Ohne `verified` läge die Willkommen-Fläche über der Startseite.
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 6, verified: true, verifiedAt: new Date().toISOString(), method: 'parent' });
    setKindStatus('AC-VERWALTER-1515');

    // Die Bitte von Hand ablegen — genau das ist hier der Prüfgegenstand: der
    // Speicher-Inhalt, den ein Gerät nach Tagen (oder nach einem Update)
    // vorfindet. Die Alt-Form ist die nackte Kennung, wie sie vor 1515 lag.
    const alt = { spaceId: s.spaceId, askedAt: s.now - 4 * s.tag };
    if (s.bitte === 'frisch') localStorage.setItem(s.key, JSON.stringify([{ spaceId: s.spaceId, askedAt: s.now }]));
    if (s.bitte === 'alt') localStorage.setItem(s.key, JSON.stringify([alt]));
    if (s.bitte === 'altformat') localStorage.setItem(s.key, JSON.stringify([s.spaceId]));
    if (s.bitte === 'zurueckgezogen') {
      localStorage.setItem(s.key, JSON.stringify([{ spaceId: s.spaceId, askedAt: s.now, withdrawn: true }]));
    }
  }, { bitte, key: WISH_KEY, spaceId: HAUS.space_id, now: Date.now(), tag: TAG_MS });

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
  await expect(page.getByText(HAUS.name)).toBeVisible();
}

/** Was wirklich im Speicher liegt — die Anzeige allein wäre kein Beleg. */
async function gespeicherteBitten(page: Page): Promise<unknown> {
  return page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), WISH_KEY);
}

const RUECKZUG = 'Bitte zurückziehen';
const BEITRETEN = { name: 'Beitreten', exact: true } as const;

test.describe('Beitritts-Bitte des Kindes (1515)', () => {
  test('frische Bitte: „Verwalter gefragt" statt Beitreten — mit Weg zurück', async ({ page }) => {
    const fehler = await openApp(page, 'frisch');
    await openDiscover(page);

    // Solange die Bitte wirklich unterwegs sein kann, bleibt es beim Abzeichen:
    // „Beitreten" wäre eine zweite Bitte auf gut Glück, und „Angefragt" wäre
    // gelogen — beim Haus ist noch nichts angekommen (1129a).
    await expect(page.getByText('Verwalter gefragt')).toBeVisible();
    await expect(page.getByRole('button', BEITRETEN)).toHaveCount(0);

    // Der Ausweg steht aber von Anfang an da — er ist die eigene Bitte des
    // Kindes, und sie zurückzunehmen braucht keine Frist.
    await expect(page.getByRole('button', { name: RUECKZUG, exact: true })).toBeVisible();

    expect(fehler, 'kein Fehler in der Konsole').toEqual([]);
  });

  test('zurückziehen: Beitreten ist wieder da — der Eintrag bleibt als Beleg stehen', async ({ page }) => {
    await openApp(page, 'frisch');
    await openDiscover(page);

    await page.getByRole('button', { name: RUECKZUG, exact: true }).click();

    await expect(page.getByText('Verwalter gefragt')).toHaveCount(0);
    await expect(
      page.getByRole('button', BEITRETEN),
      'nach dem Zurückziehen führt die Kachel wieder irgendwohin',
    ).toBeVisible();

    // Der Kern der Bauform: markiert, NICHT gelöscht. Der Eintrag ist zugleich
    // der Beleg „von diesem Gerät ging für dieses Haus einmal eine Bitte raus",
    // an dem der Empfangs-Riegel für eine vorauseilende Zusage hängt. Löschte
    // das Zurückziehen ihn, fiele eine ECHTE Zusage im selben Fenster
    // endgültig unter den Tisch — der Server puffert sie nicht.
    expect(await gespeicherteBitten(page)).toEqual([
      { spaceId: HAUS.space_id, askedAt: expect.any(Number), withdrawn: true },
    ]);
  });

  test('zurückgezogene Bitte hält die Kachel auch nach einem Neustart nicht fest', async ({ page }) => {
    await openApp(page, 'zurueckgezogen');
    await openDiscover(page);

    await expect(page.getByRole('button', BEITRETEN)).toBeVisible();
    await expect(page.getByText('Verwalter gefragt')).toHaveCount(0);
  });

  test('nach der Frist: der Grund steht an der Kachel, der Knopf ist wieder erreichbar', async ({ page }) => {
    await openApp(page, 'alt');
    await openDiscover(page);

    // **P14**: Der Grund steht dort, wo gewartet wurde, und bleibt stehen —
    // kein Toast. Er nennt, wer ihn auflösen kann (die Verwalter) und die
    // beiden nächsten Schritte.
    await expect(page.getByText(/nichts zurückgekommen/i)).toBeVisible();
    await expect(page.getByRole('button', BEITRETEN)).toBeVisible();
    await expect(page.getByText('Verwalter gefragt')).toHaveCount(0);

    // R5: Steht der Grund unten, muss ein Screenreader ihn am Knopf mithören.
    const beschrieben = await page.getByRole('button', BEITRETEN).getAttribute('aria-describedby');
    expect(beschrieben, 'der Grund gehört an den Knopf').toBe(`join-wish-${HAUS.space_id}`);
  });

  test('Alt-Eintrag ohne Uhr (Format vor 1515) bekommt denselben Ausweg', async ({ page }) => {
    await openApp(page, 'altformat');
    await openDiscover(page);

    // S15: Wer vor dem Umbau festsaß, ist genau der, um den es geht — eine
    // frische Frist ließe ihn noch einmal drei Tage sitzen.
    await expect(page.getByText(/nichts zurückgekommen/i)).toBeVisible();
    await expect(page.getByRole('button', BEITRETEN)).toBeVisible();
  });

  test('noch einmal fragen setzt die Uhr neu', async ({ page }) => {
    await openApp(page, 'alt');
    await openDiscover(page);

    await page.getByRole('button', BEITRETEN).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', BEITRETEN).click();

    // Der zweite Versuch muss wieder warten dürfen. Bliebe die alte Uhr stehen,
    // wäre er im selben Augenblick erneut überfällig — der Ausweg führte im
    // Kreis, und der Grund an der Kachel wäre eine Dauer-Anzeige.
    await expect(page.getByText('Verwalter gefragt')).toBeVisible();
    await expect(page.getByText(/nichts zurückgekommen/i)).toHaveCount(0);

    const bitten = await gespeicherteBitten(page) as { spaceId: string; askedAt: number }[];
    expect(bitten).toHaveLength(1);
    expect(bitten[0].spaceId).toBe(HAUS.space_id);
    expect(
      Date.now() - bitten[0].askedAt,
      `Uhr nicht neu gesetzt: ${Math.round((Date.now() - bitten[0].askedAt) / TAG_MS)} Tage alt`,
    ).toBeLessThan(60_000);
  });

  test('R5: der Weg zurück ist ein 44-px-Ziel und nennt sein Haus', async ({ page }) => {
    await openApp(page, 'frisch');
    await openDiscover(page);

    const knopf = page.getByRole('button', { name: RUECKZUG, exact: true });
    const box = await knopf.boundingBox();
    expect(box, 'der Knopf muss messbar sein').not.toBeNull();
    expect(box!.height, `zu niedrig: ${box!.height} px`).toBeGreaterThanOrEqual(44);
    expect(box!.width, `zu schmal: ${box!.width} px`).toBeGreaterThanOrEqual(44);

    // In einer Trefferliste steht dieser Knopf an jeder Kachel. Ohne das Haus im
    // Namen hört ein Screenreader dreimal denselben Satz und weiß nicht, welche
    // Bitte er gerade zurücknimmt.
    // 2952cz: der Name ist der sichtbare Text (Label-in-Name), das Haus kommt
    // als Beschreibung dazu — `aria-describedby` auf den Namen der Kachel.
    await expect(knopf).toHaveAccessibleDescription(new RegExp(HAUS.name));
    await expect(knopf, 'sichtbar bleibt der kurze Text').toHaveText(RUECKZUG);
  });
});
