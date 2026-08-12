/**
 * Mitglieder-Tab im Haus: im Namens-Feld steht NIE die rohe Geräte-ID
 * (Support #89, Forgejo).
 *
 * Gemeldet hat es Aras mit Screenshot: frisch aufgenommene Mitglieder standen
 * in der Liste mit ihrer Geräte-ID statt einem Namen. Ursache war der Fallback
 * `member.displayName || member.deviceId` — und der Roster-Eintrag trägt sehr
 * oft keinen brauchbaren Namen (namenloses Konto schickt seine Geräte-ID als
 * `displayName` mit; ein privates Konto ohne Verzeichnis-Eintrag schickt gar
 * keinen Namen, spaces-api 374).
 *
 * Die Rechen-Regel selbst hängt am schnellen `tests/space-member-name.smoke.mjs`.
 * DIESER Lauf prüft, was der Smoke-Test nicht sehen kann: dass die echte
 * Mitgliederliste die Regel auch WIRKLICH rendert — in beide Richtungen.
 *   • Namenloses fremdes Mitglied → Platzhalter, und die Geräte-ID taucht
 *     nirgends als Name auf.
 *   • Damit „ID weg" nicht durch schlichtes Weglassen erfüllt ist: die Kennung
 *     steht BESCHRIFTET darunter (zwei namenlose Mitglieder müssen
 *     unterscheidbar bleiben).
 *   • Namenloser Roster-Eintrag, der aber in den Kontakten steht → der
 *     Kontakt-Name, und KEINE Kennungs-Zeile (die gibt es nur, wenn nirgends
 *     ein Name bekannt ist).
 *
 * Seed-Vorlage und Öffnen-Kette: `space-channel-header-slim.spec.ts`.
 */

import { test, expect, type Page } from '@playwright/test';
import { setFskVerified, waitForOwnAccount, waitForSeededSpace } from './seed-account';

const SPACE_ID = `test-space-membername-${Date.now()}`;
const SPACE_NAME = 'Mitglieder-Namen Test';

/** Echte 12-stellige Hex-Geräte-IDs — genau die Form, die `isDeviceId` erkennt. */
const STRANGER_ID = '99aa88bb77cc';
const CONTACT_ID = 'dd44ee55ff66';
const CONTACT_NAME = 'Frau Schmidt';
const NAMED_MEMBER = 'Mara';
/** `menschen.unknownLabel` */
const PLACEHOLDER = 'Unbekannt';
/** `spaces.memberIdLabel` */
const ID_LABEL = 'Kennung';

function buildSpace(ownerId: string) {
  const now = new Date().toISOString();
  return {
    id: SPACE_ID,
    name: SPACE_NAME,
    description: 'Test',
    template: 'school',
    color: 'from-blue-600 via-purple-600 to-indigo-700',
    founderId: ownerId,
    createdAt: now,
    visibility: 'private',
    fsk: 18,
    members: [
      { deviceId: ownerId, displayName: 'Aras', role: 'founder', roles: ['founder'], joinedAt: now },
      { deviceId: 'other-member-874', displayName: NAMED_MEMBER, role: 'guest', roles: ['guest'], joinedAt: now },
      // Der gemeldete Fall: der Aufnahme-Pfad schrieb die Geräte-ID ins
      // Namens-Feld, weil die Anfrage keinen Namen mitbrachte.
      { deviceId: STRANGER_ID, displayName: STRANGER_ID, role: 'guest', roles: ['guest'], joinedAt: now },
      // Derselbe kaputte Roster-Eintrag, aber die Person steht in den Kontakten
      // — dann ist der Name lokal auflösbar.
      { deviceId: CONTACT_ID, displayName: CONTACT_ID, role: 'guest', roles: ['guest'], joinedAt: now },
    ],
    posts: [],
    channels: [],
    rooms: [],
    customRoles: [],
    tags: [],
    features: {
      channels: true, rooms: true, tasks: true, events: true, news: true, timetable: true,
      absence: true, customRoles: true, fsk: true, publicVisibility: true, identityRule: true,
    },
  };
}

async function openMembersTab(page: Page) {
  await page.route('**/whoami/**', route => route.abort());
  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');
  // Auf den ECHTEN Zustand warten, nicht auf die Uhr: Der App-Start legt die
  // Identität still an und schreibt direkt danach `initFsk()` (Stufe 0,
  // unbestätigt). Wer vor dem Ende dieses Vorgangs seedet, dem räumt `initFsk()`
  // das FSK wieder weg — das Konto ist dann unbestätigt und der
  // Erst-Start-Bildschirm fängt jeden Klick ab. Warum feste Wartezeiten das
  // nicht auffangen: tests/seed-account.ts.
  const ownerId = await waitForOwnAccount(page);
  await page.evaluate(({ space, contactId, contactName }) => {
    localStorage.setItem('aregoland_spaces', JSON.stringify([space]));
    localStorage.setItem('aregoland_spaces_order', JSON.stringify([space.id]));
    localStorage.setItem('aregoland_contacts', JSON.stringify([
      { deviceId: contactId, displayName: contactName, publicKeyJwk: {}, addedAt: new Date().toISOString() },
    ]));
  }, { space: buildSpace(ownerId), contactId: CONTACT_ID, contactName: CONTACT_NAME });
  await setFskVerified(page);
  await page.reload();
  // Der zweite Start darf das Geseedete nicht wegräumen — nachlesen statt hoffen.
  await waitForSeededSpace(page, SPACE_ID);

  await page.locator('text=Haus').first().click();
  await page.getByText(SPACE_NAME).first().click();
  await page.getByText('Mitglieder', { exact: true }).first().click();

  // Kontrolle vor jeder Messung: die Liste ist wirklich da.
  await expect(page.getByText(NAMED_MEMBER, { exact: false }).first(), 'Mitgliederliste kam nicht hoch')
    .toBeVisible({ timeout: 10_000 });
}

test('Namenloses Mitglied: Platzhalter statt Geräte-ID, Kennung beschriftet darunter', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await openMembersTab(page);

  // 1. Die rohe Geräte-ID steht in KEINEM Namens-Feld der Liste. Gemessen wird
  //    genau der Knoten, in dem vorher die ID stand (`.text-sm.font-medium`),
  //    nicht die Seite als Ganzes — die Kennungs-Zeile unten enthält die ID ja
  //    absichtlich.
  const nameTexts = await page.locator('.text-sm.font-medium').allInnerTexts();
  expect(nameTexts.some(txt => txt.includes(STRANGER_ID)),
    `rohe Geräte-ID steht wieder als Name in der Liste (${STRANGER_ID})`).toBe(false);

  // 2. Stattdessen der Platzhalter.
  await expect(page.getByText(PLACEHOLDER, { exact: false }).first(),
    'Platzhalter für das namenlose Mitglied fehlt').toBeVisible();

  // 3. Kein Informationsverlust: die Kennung steht beschriftet darunter, sonst
  //    wären zwei namenlose Mitglieder nicht mehr auseinanderzuhalten. Ohne
  //    diese Prüfung wäre Punkt 1 auch durch schlichtes Weglassen erfüllt.
  await expect(page.getByText(`${ID_LABEL}: ${STRANGER_ID}`, { exact: false }),
    'Kennung des namenlosen Mitglieds steht nirgends').toBeVisible();
});

test('Namenloser Roster-Eintrag, aber Kontakt bekannt: Kontakt-Name, keine Kennungs-Zeile', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await openMembersTab(page);

  // Der Name kommt aus den Kontakten, obwohl im Roster nur die ID stand.
  await expect(page.getByText(CONTACT_NAME, { exact: false }).first(),
    'Name aus den Kontakten wird nicht genommen').toBeVisible();

  // Und weil ein Name bekannt ist, gibt es hier KEINE Kennungs-Zeile —
  // Gegenrichtung zu Punkt 3 oben (die Zeile darf nicht überall auftauchen).
  await expect(page.getByText(`${ID_LABEL}: ${CONTACT_ID}`, { exact: false }),
    'Kennungs-Zeile steht auch bei bekanntem Namen').toHaveCount(0);
});
