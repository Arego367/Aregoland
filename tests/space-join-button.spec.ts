/**
 * Der Knopf „Beitreten" in „Häuser entdecken" (1198).
 *
 * Aras (FSK-12-Konto): „Leider dieser Button funktioniert nicht, also Beitreten.
 * Ich kann nicht drauf drucken."
 *
 * **Ursache:** Die Beitritts-Bestätigung (Aufgabe 415) lag nur im Zweig
 * `view === "detail"`. `SpacesScreen` kehrt aus jeder Ansicht eigen zurück — in
 * „Häuser entdecken" setzte der Knopf also brav `pendingJoin`, und dann stand
 * nichts auf dem Schirm: keine Meldung, kein Fehler, keine Reaktion. Seit 415
 * (Juni 2026) war der Knopf dort tot; 1156/1157 haben damit nichts zu tun.
 *
 * Geprüft wird darum beides — der Weg und die Zustellung des Dialogs:
 *   1. Antippen öffnet die Bestätigung (der gemeldete Fehler).
 *   2. Das Tipp-Ziel ist mindestens 44 px hoch (**R5**).
 *   3. Bestätigen sendet die Anfrage; die Karte zeigt danach „Angefragt".
 *   4. Derselbe Dialog kommt auch aus „Einladung annehmen" (Kurzcode) — die
 *      zweite Tür, die an derselben Ursache hing.
 *
 * Gegenprobe: `{renderJoinConfirm()}` aus dem `discover`-Zweig entfernen → 1, 2
 * (die Messung läuft weiter, der Klick nicht) und 3 werden rot; aus dem
 * `scanInvite`-Zweig entfernen → 4 wird rot.
 */

import { test, expect, type Page } from '@playwright/test';

/** Das Haus aus Aras' Screenshot: Menge {12,16,18}, ein Mitglied, AL-H-1001C. */
const HAUS = {
  space_id: 'space-1198-test',
  name: 'Test zum Beitreten',
  beschreibung: '',
  gruender_id: 'AC-FREMD-GRUENDER-1198',
  mitgliederzahl: 1,
  tags: [],
  fsk: 12,
  fsk_levels: [12, 16, 18],
  al_id: 'AL-H-1001C',
  join_identity: 'displayName',
  sprache: 'de',
};

/** Der Kurzcode-Weg liefert dieselben Angaben aus der Registry. */
const INVITE = {
  spaceId: HAUS.space_id,
  spaceName: HAUS.name,
  founderId: HAUS.gruender_id,
  founderName: 'badsfg',
  joinIdentity: 'displayName',
};

interface Aufbau {
  /** Läuft das Kalender-Abo dieses Hauses schon? (Wie im Screenshot.) */
  abo?: boolean;
  /** Nimmt der Server die Beitrittsanfrage an? */
  joinOk?: boolean;
}

/**
 * FSK-12-Konto anlegen und die App hochfahren. Aufbau wie in
 * `space-join-guardian.spec.ts`: die ECHTEN Funktionen der App statt eines von
 * Hand geschriebenen localStorage-Eintrags.
 */
async function openApp(page: Page, setup: Aufbau = {}): Promise<string[]> {
  const fehler: string[] = [];
  page.on('pageerror', (e) => fehler.push(String(e)));

  // Hinter der Test-Adresse steht nur Vite, kein Signaling-Server.
  await page.route('**/identity/id-taken*', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }),
  );
  await page.route('**/identity/revocation-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }),
  );
  // 1159: Die Fern-Stilllegung fragt an denselben Kontakt-Momenten ihren eigenen
  // Briefkasten ab. Ohne Attrappe daneben laeuft sie in denselben 404 wie der
  // Widerruf darueber — den Endpunkt gibt es (POST /identity/suspension-check),
  // nur nicht vor dem Dev-Server. Wer hier eine Attrappe braucht, braucht immer
  // beide.
  await page.route('**/identity/suspension-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }),
  );
  await page.route('**/spaces?**', (r) =>
    r.fulfill({ contentType: 'application/json', body: JSON.stringify({ spaces: [HAUS] }) }),
  );
  await page.route('**/invite/**', (r) =>
    r.fulfill({ contentType: 'application/json', body: JSON.stringify(INVITE) }),
  );
  await page.route('**/join-request', (r) =>
    setup.joinOk === false
      ? r.fulfill({ status: 403, contentType: 'application/json', body: '{"error":"fsk"}' })
      : r.fulfill({ contentType: 'application/json', body: '{"ok":true}' }),
  );

  await page.goto('/');
  await page.evaluate(async (s) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Aras Test');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    // Die Willkommen-Fläche hängt an `fsk.verified` — ohne `verified` läge sie
    // als `fixed inset-0` über der Startseite und verdeckte jede Messung.
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 12, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' });
    if (s.abo) {
      const { subscribeToSpaceCalendar } = await import('/src/app/lib/calendar-subscriptions.ts');
      await subscribeToSpaceCalendar({ id: 'space-1198-test', name: 'Test zum Beitreten', color: 'purple' });
    }
  }, { abo: setup.abo ?? false });
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-menschen"]', { state: 'visible' });
  return fehler;
}

/** Startseite → Haus → Menü → „Neues Haus". */
async function openNewSpaceMenu(page: Page): Promise<void> {
  await page.getByTestId('dashboard-tile-community').click();
  await page.getByRole('button', { name: 'Menü' }).click();
  await page.getByRole('menuitem', { name: 'Neues Haus' }).click();
}

async function openDiscover(page: Page): Promise<void> {
  await openNewSpaceMenu(page);
  await page.getByRole('button', { name: /Häuser entdecken/i }).click();
  await expect(page.getByText(HAUS.name)).toBeVisible();
}

test.describe('Beitreten in „Häuser entdecken" (1198)', () => {
  test('Antippen öffnet die Beitritts-Bestätigung', async ({ page }) => {
    // Genau Aras' Lage: FSK 12, Kalender-Abo dieses Hauses läuft schon.
    const fehler = await openApp(page, { abo: true });
    await openDiscover(page);

    await page.getByRole('button', { name: 'Beitreten', exact: true }).click();

    // Der eigentliche Befund: vorher passierte hier NICHTS — der Dialog lag im
    // falschen Ansichts-Zweig, der Knopf setzte nur unsichtbaren Zustand.
    await expect(
      page.getByRole('dialog'),
      'der Knopf muss die Bestätigung öffnen, nicht stumm bleiben',
    ).toBeVisible();
    await expect(page.getByText(`${HAUS.name} beitreten`)).toBeVisible();

    // Ein stummer Knopf war auch kein Absturz — die Gegenprobe, dass hier
    // wirklich nichts unter den Tisch fällt.
    expect(fehler, 'kein Fehler in der Konsole').toEqual([]);
  });

  test('das Tipp-Ziel ist mindestens 44 px hoch (R5)', async ({ page }) => {
    await openApp(page, { abo: true });
    await openDiscover(page);

    const knopf = page.getByRole('button', { name: 'Beitreten', exact: true });
    const box = await knopf.boundingBox();

    // Der frühere Eigenbau-Knopf maß 28 px. Der Baustein `Button` bringt die
    // 44 px in jeder Größe mit — misst hier also die Umstellung auf **P3** mit.
    expect(box, 'der Knopf muss messbar sein').not.toBeNull();
    expect(box!.height, `zu niedrig: ${box!.height} px`).toBeGreaterThanOrEqual(44);
    expect(box!.width, `zu schmal: ${box!.width} px`).toBeGreaterThanOrEqual(44);
  });

  test('Bestätigen sendet die Anfrage — die Karte zeigt „Angefragt"', async ({ page }) => {
    await openApp(page);
    await openDiscover(page);

    await page.getByRole('button', { name: 'Beitreten', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    // Das Haus verlangt den Anzeigenamen — er steht vor dem Einwilligen da.
    await expect(dialog.getByText('Aras Test')).toBeVisible();

    const anfrage = page.waitForRequest((r) => r.url().includes('/join-request') && r.method() === 'POST');
    await dialog.getByRole('button', { name: 'Beitreten', exact: true }).click();
    const gesendet = await anfrage;

    // 1157: Der Eigentümer-Nachweis muss mitreisen, sonst weist der Server mit
    // 401 ab. Ein Beitritt, der ohne Signatur losläuft, wäre nur scheinbar heil.
    const body = JSON.parse(gesendet.postData() ?? '{}');
    expect(body.signature, 'Eigentümer-Nachweis fehlt (1157)').toBeTruthy();
    expect(body.user_public_key_jwk, 'öffentlicher Schlüssel fehlt (1157)').toBeTruthy();
    // Der Name reist verschlossen, nie im Server-Klartext.
    expect(body.user_name).toBe('');

    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(
      page.getByText('Angefragt'),
      'nach dem Senden steht der Zustand an der Karte',
    ).toBeVisible();
  });

  test('scheitert die Anfrage, steht der Grund da (P14)', async ({ page }) => {
    await openApp(page, { joinOk: false });
    await openDiscover(page);

    await page.getByRole('button', { name: 'Beitreten', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Beitreten', exact: true }).click();

    // Ein „geht nicht" ohne Grund ist keine Antwort — der Server lehnt ab (403),
    // und das muss auf dem Schirm ankommen statt still zu verpuffen. Seit der
    // Umstellung auf die Absage am Ort (`0 App Module.md` 0.1.56) nennt sie den
    // Grund GETRENNT: hier hat das Haus abgelehnt, also sagt sie genau das —
    // und nicht mehr „bitte versuche es erneut", was bei einer Ablehnung ins
    // Leere läuft.
    await expect(page.getByText(/nimmt deine Anfrage nicht an/i)).toBeVisible();
    // Sie steht IM Dialog, unter dem Knopf, der sie ausgelöst hat — und der
    // Dialog bleibt dafür offen (vorher schloss er, und ein Toast trug den
    // Grund sechs Sekunden lang davon).
    await expect(page.getByRole('dialog')).toBeVisible();
    // Und die Karte darf NICHT „Angefragt" zeigen — es liegt ja nichts vor.
    await expect(page.getByText('Angefragt')).toHaveCount(0);
  });

  test('auch aus „Einladung annehmen" kommt die Bestätigung', async ({ page }) => {
    await openApp(page);
    await openNewSpaceMenu(page);
    await page.getByRole('button', { name: /Einladung annehmen/i }).click();

    // Zweite Tür an derselben Ursache: der Kurzcode setzt denselben Zustand,
    // und auch dieser Zweig kehrt eigen zurück.
    await page.getByRole('textbox').first().fill('ABCD12');
    await page.getByRole('button', { name: 'Bestätigen' }).click();

    await expect(
      page.getByRole('dialog'),
      'der Kurzcode-Weg endete bisher genauso im Nichts',
    ).toBeVisible();
    await expect(page.getByText(`${HAUS.name} beitreten`)).toBeVisible();
  });
});
