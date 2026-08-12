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

/** Ein Haus im lokalen Speicher — der Beleg für „ist schon Mitglied". */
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

  await page.goto('/');
  await page.evaluate(async (s) => {
    const { createIdentity, setKindStatus } = await import('/src/app/auth/identity.ts');
    await createIdentity('Haus Tester');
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
    if (s.mitHaus) localStorage.setItem('aregoland_spaces', JSON.stringify(s.haeuser));
    if (s.sucheAus) localStorage.setItem('aregoland_child_space_search', 'false');
  }, { ...setup, haeuser: EIN_HAUS });
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-menschen"]', { state: 'visible' });
}

/**
 * Von der Startseite ins „Neues Haus"-Menü, in dem „Häuser entdecken" und
 * „Einladung annehmen" stehen. Die Seiten-Aktionen des Kopfes liegen im
 * Menü-Baustein (0.1.33) — erst aufklappen, dann wählen.
 */
async function openNewSpaceMenu(page: Page): Promise<void> {
  await page.getByTestId('dashboard-tile-community').click();
  await page.getByRole('button', { name: 'Menü' }).click();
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
