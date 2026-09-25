/**
 * Deckblatt 1182 — der externe Kalender-Feed sagt seinen echten Zustand.
 *
 * Der Abschnitt „Externer Kalender-Feed" in den Haus-Einstellungen las seinen
 * Zustand ausschließlich aus `sessionStorage`. Der endet mit dem Browser-Tab:
 * in JEDEM neuen Tab und auf JEDEM anderen Gerät stand der Feed damit auf
 * „aus" und zeigte den „Aktivieren"-Knopf — auch wenn er in Wahrheit lief und
 * die alte Adresse weiter auslieferte. Der Gründer sah einen offenen
 * Dauer-Lesezugang auf seinen Haus-Kalender nicht und kam an den Abschalt-Knopf
 * nicht heran (S6 — der Sicherheits-Zustand ist immer sichtbar).
 *
 * Gemessen wird hier genau das, was kein Server-Smoke sieht: was die
 * OBERFLÄCHE tut, wenn man den Abschnitt aufklappt.
 *
 *   1. Aufklappen FRAGT nur nach — es schaltet nichts an. Das ist die Falle,
 *      die der alte Kommentar an Ort und Stelle benannte: die einzige Adresse
 *      war der POST, und der legt bei fehlendem Token eins an.
 *   2. Läuft der Feed, stehen Adresse und Abschalt-Knopf da — ohne dass je
 *      etwas im Sitzungs-Speicher lag (frischer Tab, anderes Gerät).
 *   3. Können wir nicht nachsehen, behaupten wir kein „aus". Dann steht dort,
 *      dass wir es nicht wissen, plus der Weg zurück zur Wahrheit (P14).
 *
 * Lauf: `npx playwright test tests/caldav-feed-state.spec.ts`
 */

import { test, expect, type Page } from '@playwright/test';
import { setFskVerified, waitForOwnAccount, waitForSeededSpace } from './seed-account';
import { stableBoundingBox } from './stable-box';

const SPACE_ID = `test-space-caldav-${Date.now()}`;
const SPACE_NAME = 'CalDAV-Zustand Test';
const LAUFENDER_TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';

function buildSpace(ownerId: string) {
  const now = new Date().toISOString();
  return {
    id: SPACE_ID,
    name: SPACE_NAME,
    description: 'Test',
    template: 'club',
    color: 'from-blue-600 via-purple-600 to-indigo-700',
    identityRule: 'real_name',
    founderId: ownerId,
    createdAt: now,
    // Der Abschnitt gibt es nur am ÖFFENTLICHEN Haus — nur dort kann ein
    // Drittanbieter den Kalender überhaupt abrufen.
    visibility: 'public',
    fsk: 18,
    members: [
      { deviceId: ownerId, displayName: 'Aras', role: 'founder', roles: ['founder'], joinedAt: now },
    ],
    posts: [],
    channels: [{
      id: `ch-global-${SPACE_ID}`, spaceId: SPACE_ID, name: 'Global', isGlobal: true,
      readRoles: ['founder'], writeRoles: ['founder'],
      public: true, createdAt: now, unreadCount: 0,
    }],
    rooms: [],
    customRoles: [],
    tags: [],
    features: {
      channels: true, rooms: true, tasks: true, events: true, news: true, timetable: true,
      absence: true, customRoles: true, fsk: true, publicVisibility: true, identityRule: true,
    },
  };
}

interface Aufrufe { get: number; post: number; delete: number }

/**
 * Fängt JEDEN Zugriff auf `/spaces/<id>/caldav-token` ab und zählt ihn nach
 * Methode. `antwort` entscheidet, was der Server auf das LESEN sagt; `null`
 * heißt „gar nicht erreichbar".
 */
async function abfangen(
  page: Page,
  antwort: { active: boolean; caldav_token: string | null } | null,
): Promise<Aufrufe> {
  const aufrufe: Aufrufe = { get: 0, post: 0, delete: 0 };
  await page.route('**/spaces/**/caldav-token**', async (route) => {
    const m = route.request().method();
    if (m === 'GET') aufrufe.get++;
    else if (m === 'POST') aufrufe.post++;
    else if (m === 'DELETE') aufrufe.delete++;
    if (m === 'GET') {
      if (!antwort) { await route.abort(); return; }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, ...antwort, public: true }),
      });
      return;
    }
    // Ein POST wäre hier schon der Fehler — die Antwort ist nur Kulisse.
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, caldav_token: 'ffffffffffffffffffffffffffffffff' }),
    });
  });
  return aufrufe;
}

async function hausOeffnen(page: Page) {
  await page.route('**/whoami/**', route => route.abort());
  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');
  const ownerId = await waitForOwnAccount(page);
  const space = buildSpace(ownerId);
  await page.evaluate(({ space }) => {
    localStorage.setItem('aregoland_spaces', JSON.stringify([space]));
    localStorage.setItem('aregoland_spaces_order', JSON.stringify([space.id]));
  }, { space });
  await setFskVerified(page);
  await page.reload();
  await waitForSeededSpace(page, SPACE_ID);

  await page.locator('text=Haus').first().click();
  await page.getByText(SPACE_NAME).first().click();
  await page.getByText('Einstellungen', { exact: true }).first().click();
}

/** Den Abschnitt aufklappen — der Moment, um den es geht. */
async function abschnittAufklappen(page: Page) {
  await page.getByText('Externer Kalender-Feed', { exact: true }).first().click();
}

test('Aufklappen fragt nur nach — es schaltet keinen Feed an', async ({ page }) => {
  test.setTimeout(60_000);
  const aufrufe = await abfangen(page, { active: false, caldav_token: null });
  await hausOeffnen(page);
  await abschnittAufklappen(page);

  // Der Zustand steht da, statt nur der Knopf.
  await expect(page.getByText(/Der Feed ist aus\./)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Feed aktivieren' })).toBeVisible();

  // Und genau das hier ist der Kern: gelesen ja, geschrieben nein.
  // 2339: no navigation can land during this poll — its callback reads a Node-side counter and
  // cannot throw.
  await expect.poll(() => aufrufe.get, { timeout: 10_000 }).toBeGreaterThan(0);
  expect(aufrufe.post, 'Aufklappen darf NIE einen Feed anlegen').toBe(0);
  expect(aufrufe.delete).toBe(0);
});

test('Läuft der Feed, stehen Adresse und Abschalt-Knopf da — ohne Sitzungs-Speicher', async ({ page }) => {
  test.setTimeout(60_000);
  const aufrufe = await abfangen(page, { active: true, caldav_token: LAUFENDER_TOKEN });
  await hausOeffnen(page);

  // Der Fall aus dem Deckblatt: frischer Tab, im Sitzungs-Speicher steht nichts.
  const vorher = await page.evaluate((id) => sessionStorage.getItem(`aregoland_caldav_${id}`), SPACE_ID);
  expect(vorher, 'Ausgangslage: nichts zwischengespeichert').toBeNull();

  await abschnittAufklappen(page);

  await expect(page.getByText(/Der Feed läuft\./)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText(new RegExp(`calendar\\.ics\\?token=${LAUFENDER_TOKEN}`))).toBeVisible();
  await expect(page.getByRole('button', { name: 'Feed deaktivieren' })).toBeVisible();
  // Der „Aktivieren"-Knopf wäre hier gerade die Lüge von früher.
  await expect(page.getByRole('button', { name: 'Feed aktivieren' })).toHaveCount(0);
  expect(aufrufe.post).toBe(0);
});

test('Konnten wir nicht nachsehen, behaupten wir kein Aus', async ({ page }) => {
  test.setTimeout(60_000);
  const aufrufe = await abfangen(page, null);
  await hausOeffnen(page);
  await abschnittAufklappen(page);

  await expect(page.getByText(/wissen darum gerade nicht, ob der Feed läuft/)).toBeVisible({ timeout: 10_000 });
  // Weder „aus" behaupten noch zum Anschalten einladen: der Feed KÖNNTE laufen.
  await expect(page.getByText(/Der Feed ist aus\./)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Feed aktivieren' })).toHaveCount(0);
  expect(aufrufe.post).toBe(0);

  // P14: der Weg zurück zur Wahrheit steht dabei — und er fragt wirklich neu.
  const nochmal = page.getByRole('button', { name: 'Nochmal nachsehen' });
  await expect(nochmal).toBeVisible();
  const vorKlick = aufrufe.get;
  await nochmal.click();
  // 2339: no navigation can land during this poll — its callback reads a Node-side counter and
  // cannot throw.
  await expect.poll(() => aufrufe.get, { timeout: 10_000 }).toBeGreaterThan(vorKlick);

  // R5: der Knopf ist mit Tastatur und Finger erreichbar (Touch-Ziel >= 44 px).
  const box = await stableBoundingBox(nochmal);
  expect(box.height, 'Touch-Ziel-Höhe').toBeGreaterThanOrEqual(44);
});
