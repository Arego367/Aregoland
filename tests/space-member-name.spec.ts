/**
 * Mitglieder-Tab im Haus: in der Liste steht NIE die rohe Geräte-ID
 * (Support #89, Forgejo).
 *
 * Gemeldet hat es Aras mit Screenshot: frisch aufgenommene Mitglieder standen
 * in der Liste mit ihrer Geräte-ID statt einem Namen. Ursache war der Fallback
 * `member.displayName || member.deviceId` — und der Roster-Eintrag trägt sehr
 * oft keinen brauchbaren Namen (namenloses Konto schickt seine Geräte-ID als
 * `displayName` mit; ein privates Konto ohne Verzeichnis-Eintrag schickt gar
 * keinen Namen, spaces-api 374).
 *
 * 1101a hat die Regel verschärft: die Geräte-ID steht NIRGENDS mehr in der
 * Oberfläche — auch nicht als beschriftete Kennung unter dem Namen, wie es die
 * erste Fassung dieses Laufs noch verlangte. An ihre Stelle tritt die AL-ID, die
 * seither im Roster mitreist (`SpaceMember.alId`). Sie ist keine zweite Zeile
 * mehr, sondern die letzte lesbare Stufe der Namens-Kaskade selbst — dieselbe
 * Rolle wie im Kanal-Chat und in jeder anderen Liste.
 *
 * Die Rechen-Regel selbst hängt am schnellen `tests/space-member-name.smoke.mjs`.
 * DIESER Lauf prüft, was der Smoke-Test nicht sehen kann: dass die echte
 * Mitgliederliste die Regel auch WIRKLICH rendert — in alle Richtungen.
 *   • Namenloses Mitglied MIT AL-ID → die AL-ID, nicht die Geräte-ID. Das ist
 *     zugleich die Antwort auf #89s „nicht durch Weglassen erfüllen": zwei
 *     namenlose Mitglieder bleiben an ihren AL-IDs unterscheidbar.
 *   • Namenloses Mitglied OHNE AL-ID (Bestand, seit dem Umbau nie geöffnet) →
 *     Platzhalter. Kein Ersatz-Wert, denn die Geräte-ID ist keiner mehr.
 *   • Namenloser Roster-Eintrag, der aber in den Kontakten steht → der
 *     Kontakt-Name schlägt die Kennung.
 *   • Und in keinem der drei Fälle steht die Geräte-ID irgendwo auf dem Schirm.
 *
 * Gegenprobe (rot gesehen): in `memberNameInfo` den AL-ID-Zweig entfernt
 * (`const best = resolved`) → Fall 1 rot. Die Geräte-ID als Rückfall wieder
 * eingesetzt → die Sicht-Prüfungen rot.
 *
 * Seed-Vorlage und Öffnen-Kette: `space-channel-header-slim.spec.ts`.
 */

import { test, expect, type Page } from '@playwright/test';
import { setFskVerified, waitForOwnAccount, waitForSeededSpace } from './seed-account';

const SPACE_ID = `test-space-membername-${Date.now()}`;
const SPACE_NAME = 'Mitglieder-Namen Test';

/** Echte 12-stellige Hex-Geräte-IDs — genau die Form, die `isDeviceId` erkennt. */
const STRANGER_ID = '99aa88bb77cc';
/** Bestands-Mitglied: namenlos UND ohne AL-ID im Roster. */
const LEGACY_ID = '11bb22cc33dd';
const CONTACT_ID = 'dd44ee55ff66';
const CONTACT_NAME = 'Frau Schmidt';
const NAMED_MEMBER = 'Mara';
/** Die AL-ID, die das namenlose Mitglied selbst in den Roster gestellt hat. */
const STRANGER_AL_ID = 'AL-7F3KQ2';
/** Ein Kontakt hat einen Namen — seine AL-ID darf darum NICHT angezeigt werden. */
const CONTACT_AL_ID = 'AL-9WX4M1';
/** `menschen.unknownLabel` */
const PLACEHOLDER = 'Unbekannt';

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
      // Namens-Feld, weil die Anfrage keinen Namen mitbrachte. Seine AL-ID hat
      // das Mitglied selbst in den Roster gestellt (1101a) — sie ist das
      // Einzige, was hier lesbar von ihm bekannt ist.
      { deviceId: STRANGER_ID, displayName: STRANGER_ID, role: 'guest', roles: ['guest'], joinedAt: now,
        alId: STRANGER_AL_ID, alIdAt: now },
      // Bestands-Mitglied: derselbe kaputte Eintrag, aber ohne AL-ID — es hat
      // das Haus seit dem Umbau nicht geöffnet.
      { deviceId: LEGACY_ID, displayName: LEGACY_ID, role: 'guest', roles: ['guest'], joinedAt: now },
      // Derselbe kaputte Roster-Eintrag, aber die Person steht in den Kontakten
      // — dann ist der Name lokal auflösbar und schlägt jede Kennung.
      { deviceId: CONTACT_ID, displayName: CONTACT_ID, role: 'guest', roles: ['guest'], joinedAt: now,
        alId: CONTACT_AL_ID, alIdAt: now },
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

test('Namenloses Mitglied: AL-ID statt Geräte-ID, Platzhalter wenn auch die fehlt', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await openMembersTab(page);

  // 1. Kein Informationsverlust: das namenlose Mitglied ist an seiner AL-ID zu
  //    erkennen — sonst wären zwei namenlose Mitglieder nicht mehr
  //    auseinanderzuhalten und Punkt 3 wäre auch durch schlichtes Weglassen
  //    erfüllt.
  await expect(page.getByText(STRANGER_AL_ID, { exact: false }).first(),
    'AL-ID des namenlosen Mitglieds steht nirgends').toBeVisible();

  // 2. Ohne AL-ID gibt es nichts Anzeigbares — dann der Platzhalter. Gemessen im
  //    Namens-Knoten, damit ein „Unbekannt" aus einer anderen Ecke der Seite
  //    nicht durchgeht.
  const nameTexts = await page.locator('.text-sm.font-medium').allInnerTexts();
  expect(nameTexts.some(txt => txt.includes(PLACEHOLDER)),
    'Platzhalter für das namenlose Mitglied ohne AL-ID fehlt').toBe(true);

  // 3. Und die rohe Geräte-ID steht NIRGENDS auf dem Schirm — weder als Name
  //    noch als beschriftete Kennung darunter (1101a). Darum die ganze Seite,
  //    nicht nur das Namens-Feld.
  const rumpf = await page.locator('body').innerText();
  for (const id of [STRANGER_ID, LEGACY_ID, CONTACT_ID]) {
    expect(rumpf.includes(id), `rohe Geräte-ID steht in der Mitgliederliste (${id})`).toBe(false);
  }
});

test('Namenloser Roster-Eintrag, aber Kontakt bekannt: Kontakt-Name schlägt die Kennung', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await openMembersTab(page);

  // Der Name kommt aus den Kontakten, obwohl im Roster nur die ID stand.
  await expect(page.getByText(CONTACT_NAME, { exact: false }).first(),
    'Name aus den Kontakten wird nicht genommen').toBeVisible();

  // Und weil ein Name bekannt ist, taucht seine AL-ID gar nicht erst auf —
  // Gegenrichtung zu Punkt 1 oben: die Kennung ist die letzte Stufe, keine
  // Zusatz-Zeile, die überall mitläuft.
  await expect(page.getByText(CONTACT_AL_ID, { exact: false }),
    'AL-ID steht auch bei bekanntem Namen').toHaveCount(0);
});
