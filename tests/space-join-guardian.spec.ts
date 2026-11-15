/**
 * Was ein Kind vom Haus sieht (1129b).
 *
 * Aras (1104t / 1129): „FSK 0/6 dürfen nur nicht eigenständig beitreten, das
 * muss dann Verwalter/Elternteil entscheiden" — und für ein Konto, dem gar kein
 * Verwalter zustimmen könnte: „am besten Haus verstecken komplett."
 *
 * **Der Schutz liegt am Server** (`spaceJoinGuardianDenial`, geprüft in
 * `signaling-server/space-join-guardian.smoke.mjs`). Hier wird nur die
 * Oberfläche gemessen — sie soll keinen Weg zeigen, der nirgendwo hinführt.
 *
 * Geprüft wird beides, sonst wäre der Test auch mit einer kaputten Startseite
 * grün:
 *   1. Konto unter 12 OHNE Verwalter, ohne Haus → Haus-Kachel fehlt ganz.
 *   2. Dasselbe Konto, aber schon in einem Haus → Kachel bleibt (**P5**: es
 *      wird nichts weggenommen, was schon da war).
 *   3. Kind unter 12 MIT Verwalter → Kachel da (Beitreten läuft über ihn).
 *   4. Erwachsener (FSK 18) ohne Haus → Kachel da (die Regel trifft nur Kinder
 *      und unbestätigte Konten).
 *   5. Verwalter-Schalter „Häuser finden" aus → der Eintrag „Häuser entdecken"
 *      steht nicht mehr im Haus-Menü; an → er steht da.
 *
 * Gegenprobe: `isSpacesTileHidden` in `space-join-guardian.ts` auf
 * `return false` setzen → 1 wird rot. Auf `return true` → 2, 3 und 4 werden rot.
 */

import { test, expect, type Page } from '@playwright/test';

/**
 * Ein Haus im lokalen Speicher — der Beleg für „ist schon Mitglied". 2945ai:
 * das eigene Gerät steht in `members` (beim Seeden eingesetzt) — ein Haus über
 * der eigenen Stufe, in dem man NICHT steht, lädt die App gar nicht
 * (`space-fsk-load.ts`), und dann gäbe es hier nichts zu messen.
 */
const EIN_HAUS = [{
  id: 'space-1129-test',
  name: 'Bestands-Haus',
  description: '',
  template: 'custom',
  color: '',
  founderId: 'AC-FREMD-GRUENDER',
  members: [],
  posts: [],
  channels: [],
  rooms: [],
  customRoles: [],
  tags: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  visibility: 'private',
  fsk: 18,
}];

interface Setup {
  level: number;
  /** Verwalter-ID — leer heißt: kein Verwalter (das Konto kommt nirgends rein). */
  guardian?: string;
  /** Liegt schon ein Haus im Speicher? */
  mitHaus?: boolean;
  /** Verwalter-Schalter „Häuser finden" (Default an). */
  sucheAus?: boolean;
}

/**
 * Identität anlegen und die App in einem bestimmten Zustand hochfahren. Aufbau
 * wie in `fsk-tiles.spec.ts`: die ECHTEN Funktionen der App statt eines von Hand
 * geschriebenen localStorage-Eintrags — ein selbstgebauter hält der Bootstrap
 * für ungültig und legt still eine frische Identität an.
 */
async function openApp(page: Page, setup: Setup): Promise<void> {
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

  await page.goto('/');
  await page.evaluate(async (s) => {
    const { createIdentity, setKindStatus } = await import('/src/app/auth/identity.ts');
    const me = await createIdentity('Haus Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    // Die Willkommen-Fläche hängt an `fsk.verified` — ohne `verified` läge sie
    // als `fixed inset-0` über der Startseite und verdeckte jede Messung.
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({
      level: s.level as 0 | 6 | 12 | 16 | 18,
      verified: true,
      verifiedAt: new Date().toISOString(),
      method: s.level >= 12 ? 'eudi' : 'parent',
    });
    if (s.guardian) setKindStatus(s.guardian);
    if (s.mitHaus) {
      const haeuser = s.haeuser.map((h) => ({
        ...h,
        members: [{ deviceId: me.deviceId, displayName: 'Haus Tester', role: 'guest', roles: ['guest'], joinedAt: h.createdAt }],
      }));
      localStorage.setItem('aregoland_spaces', JSON.stringify(haeuser));
    }
    if (s.sucheAus) localStorage.setItem('aregoland_child_space_search', 'false');
  }, { ...setup, haeuser: EIN_HAUS });
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-menschen"]', { state: 'visible' });
}

/**
 * Von der Startseite ins Kopf-Menü der Haus-Liste — die Ebene, auf der Aras
 * nachgesehen hat (1154).
 */
async function openSpacesHeaderMenu(page: Page): Promise<void> {
  await page.getByTestId('dashboard-tile-community').click();
  await page.getByRole('button', { name: 'Menü' }).click();
}

/**
 * Von der Startseite ins „Neues Haus"-Menü, in dem „Häuser entdecken" und
 * „Einladung annehmen" stehen. Die Seiten-Aktionen des Kopfes liegen im
 * Menü-Baustein (0.1.33) — erst aufklappen, dann wählen.
 */
async function openNewSpaceMenu(page: Page): Promise<void> {
  await openSpacesHeaderMenu(page);
  await page.getByRole('menuitem', { name: 'Neues Haus' }).click();
}

test.describe('Was ein Kind vom Haus sieht (1129b)', () => {
  test('unter 12 ohne Verwalter und ohne Haus: die Haus-Kachel fehlt ganz', async ({ page }) => {
    await openApp(page, { level: 6 });

    // Katalog-Regel 1: ausgeblendet heißt GAR NICHT im DOM — kein grauer Knopf,
    // kein Schloss, kein Hinweis. Ein Hinweis wäre der stärkere Zeigefinger.
    await expect(
      page.getByTestId('dashboard-tile-community'),
      'ohne Verwalter kommt das Konto in kein Haus — die Kachel führt nirgendwo hin',
    ).toHaveCount(0);

    // Gegenprobe im selben Zustand: die übrigen freien Kacheln stehen weiter da.
    await expect(page.getByTestId('dashboard-tile-menschen')).toBeVisible();
    await expect(page.getByTestId('dashboard-tile-diary')).toBeVisible();
  });

  test('unter 12 ohne Verwalter, aber schon in einem Haus: die Kachel bleibt', async ({ page }) => {
    await openApp(page, { level: 6, mitHaus: true });

    // P5: Es wird nichts weggenommen, was schon da war. Nur Suche und Beitritt
    // sind zu — die bestehenden Häuser bleiben erreichbar.
    await expect(
      page.getByTestId('dashboard-tile-community'),
      'ein bestehendes Haus darf nicht hinter einer verschwundenen Kachel landen',
    ).toBeVisible();
  });

  test('unter 12 MIT Verwalter: die Kachel ist da', async ({ page }) => {
    await openApp(page, { level: 6, guardian: 'AC-VERWALTER-1129' });

    // Beitreten läuft über den Verwalter (1129a) — der Weg führt also zu etwas.
    await expect(page.getByTestId('dashboard-tile-community')).toBeVisible();
  });

  test('Erwachsener ohne Haus: die Kachel ist da', async ({ page }) => {
    await openApp(page, { level: 18 });

    await expect(
      page.getByTestId('dashboard-tile-community'),
      'ab 12 tritt jeder selbst bei — die Regel trifft ihn nicht',
    ).toBeVisible();
  });

  test('Verwalter-Schalter „Häuser finden" aus: kein Eintrag „Häuser entdecken"', async ({ page }) => {
    await openApp(page, { level: 6, guardian: 'AC-VERWALTER-1129', sucheAus: true });

    await openNewSpaceMenu(page);

    await expect(
      page.getByRole('button', { name: /Häuser entdecken/i }),
      'der Verwalter hat die Haus-Suche abgeschaltet',
    ).toHaveCount(0);
    // Der Einladungs-Weg BLEIBT: daraus wird eine Bitte an den Verwalter (1129a),
    // er führt also zu etwas.
    await expect(page.getByRole('button', { name: /Einladung annehmen/i })).toBeVisible();
  });

  test('Verwalter-Schalter an (Vorgabe): „Häuser entdecken" steht da', async ({ page }) => {
    await openApp(page, { level: 6, guardian: 'AC-VERWALTER-1129' });

    await openNewSpaceMenu(page);

    await expect(
      page.getByRole('button', { name: /Häuser entdecken/i }),
      'Vorgabe ist AN — die Stufe filtert bereits, was gefunden wird',
    ).toBeVisible();
  });
});


/**
 * Die Haus-Suche im Kopf-Menü (1154).
 *
 * Aras sah mit einem FSK-12-Konto keinen Eintrag zum Suchen, mit seinem
 * FSK-18-Konto schon, und las das als Alters-Sperre. Gemessen war es etwas
 * anderes: Der einzige Eintrag mit einer Lupe hieß „Haus suchen…", filterte aber
 * nur die EIGENEN Häuser — und den gibt es erst, wenn schon ein Haus da ist. Sein
 * 18er-Konto hatte Häuser, sein 12er nicht. Die Stufe hatte damit nie etwas damit
 * zu tun; genau das hält der zweite Test fest, damit die Erklärung nicht wieder
 * auf die Stufe rutscht.
 *
 * Die Suche ist nach `fsk-catalog.ts` KEINE gestufte Funktion — gefiltert
 * wird allein ihr Ergebnis, am Server, nach der eigenen Stufe.
 *
 * Gegenprobe: den Kopf-Eintrag `discover` in `SpacesScreen.tsx` wieder hinter
 * `spaces.length > 0` hängen → Test 1 und 2 werden rot. `!searchHidden` davor
 * entfernen → Test 3 wird rot.
 */
test.describe('Haus-Suche im Kopf-Menü (1154)', () => {
  test('FSK 12 ohne Haus: „Häuser entdecken" steht im Kopf-Menü', async ({ page }) => {
    await openApp(page, { level: 12 });

    await openSpacesHeaderMenu(page);

    await expect(
      page.getByRole('menuitem', { name: /Häuser entdecken/i }),
      'wer noch in keinem Haus ist, ist genau der, der suchen will',
    ).toBeVisible();

    // Der Eintrag muss auch hinführen, nicht nur dastehen — und der Zurück-Pfeil
    // zurück auf die Liste, nicht auf „Neues Haus" (der Schirm, von dem dieses
    // Konto nie kam).
    await page.getByRole('menuitem', { name: /Häuser entdecken/i }).click();
    await expect(page.getByPlaceholder('Haus suchen…')).toBeVisible();

    // 4873 (0.1.120): on a wide window Discover stands beside the list — its
    // „Zurück" is the one in the rightmost column.
    await page.getByRole('button', { name: 'Zurück' }).last().click();
    await expect(page.getByRole('button', { name: 'Menü' })).toBeVisible();
    await expect(page.getByText('Noch kein Haus')).toBeVisible();
  });

  test('Erwachsener ohne Haus: derselbe Eintrag — die Stufe macht keinen Unterschied', async ({ page }) => {
    await openApp(page, { level: 18 });

    await openSpacesHeaderMenu(page);

    await expect(
      page.getByRole('menuitem', { name: /Häuser entdecken/i }),
      'derselbe Zustand wie bei 12 — sonst wäre die Stufe doch im Spiel',
    ).toBeVisible();
  });

  test('Verwalter-Schalter „Häuser finden" aus: auch im Kopf-Menü kein Eintrag', async ({ page }) => {
    await openApp(page, { level: 6, guardian: 'AC-VERWALTER-1129', sucheAus: true });

    await openSpacesHeaderMenu(page);

    await expect(
      page.getByRole('menuitem', { name: /Häuser entdecken/i }),
      'der zweite Weg darf keine Tür um den Verwalter-Schalter herum sein',
    ).toHaveCount(0);
  });

  test('mit Haus: Suche und Listen-Filter sind zwei verschiedene Einträge', async ({ page }) => {
    await openApp(page, { level: 12, mitHaus: true });

    await openSpacesHeaderMenu(page);

    // Der Wortlaut ist der Kern des Befunds: zweimal „Haus suchen" für zwei
    // verschiedene Dinge war die Falle.
    await expect(page.getByRole('menuitem', { name: /Häuser entdecken/i })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /In meinen Häusern suchen/i })).toBeVisible();
  });
});
