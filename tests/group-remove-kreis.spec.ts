/**
 * „Gruppe entfernen" im Kreis (11.26, Support #111).
 *
 * Der Befund: „Im Kreis kann ich meine alte Gruppe nicht löschen." Es GAB einen
 * Weg (Gruppen-Profil → „Gruppe verlassen"), aber vier Tipps tief — gefunden hat
 * ihn niemand. Jetzt sitzt er unten im Verwalten-Blatt der Gruppe.
 *
 * Geprüft wird der ECHTE Klickpfad in der laufenden App, nicht die Logik — die
 * steht in `tests/group-teardown.smoke.mjs`. Hier geht es um genau das, was ein
 * Smoke-Test nicht sieht: dass der Knopf da ist, wo er sein soll, dass die
 * Rückfrage über dem Blatt liegt (`layer="stacked"`) und dass die Verdrahtung
 * Knopf → Prop → App → Aufräum-Stelle wirklich hängt. Eine fehlende Prop wäre
 * hier ein stiller Klick ins Leere.
 *
 * Läuft als:  npx playwright test tests/group-remove-kreis.spec.ts
 */

import { test, expect, type Page } from '@playwright/test';

const GROUP_ID = 'group-e2e-weg';
const GROUP_NAME = 'Alte Wandergruppe';

/** App mit Identität hochfahren (Aufbau wie `fsk-tiles.spec.ts`). */
async function bootApp(page: Page): Promise<void> {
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
  await page.evaluate(async () => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Gruppen Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' });
  });
}

/** Eine Gruppe mit Inhalt anlegen — über die echten Schreib-Wege, kein Handbau. */
async function seedGroup(page: Page, groupId: string, name: string): Promise<void> {
  await page.evaluate(async ({ groupId: gid, name: gname }) => {
    const { saveGroupMeta, saveGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    const { savePersistedChat } = await import('/src/app/lib/chats.ts');
    saveGroupMeta({ id: gid, name: gname, createdAt: new Date().toISOString() });
    saveGroupMembers(gid, [{ deviceId: 'AC-FREMD-1', displayName: 'Mitglied', role: 'member' }]);
    savePersistedChat({
      id: gid, name: gname, avatarUrl: '', isGroup: true, lastMessage: '',
      roomId: gid, time: '10:00', sortKey: Date.now(), unreadCount: 0,
    });
    // Ein Inhalt, der beim Entfernen mitfallen MUSS (R6) — sonst prüft der
    // Test nur, dass die Karte verschwindet, und der Rest bliebe unbemerkt.
    const pins = [{
      id: 'pin-e2e', groupId: gid, authorDeviceId: 'AC-FREMD-1', authorName: 'Mitglied',
      text: 'Treffpunkt Bahnhof', order: 1,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    }];
    localStorage.setItem('aregoland_pinboard', JSON.stringify(pins));
  }, { groupId, name });
}

test('Kreis: Gruppe über das Verwalten-Blatt entfernen', async ({ page }) => {
  await bootApp(page);
  await seedGroup(page, GROUP_ID, GROUP_NAME);
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-kreis"]', { state: 'visible' });
  await page.click('[data-testid="dashboard-tile-kreis"]');

  // 1. Die Gruppe steht im Kreis.
  const karte = page.getByRole('button', { name: new RegExp(GROUP_NAME) }).first();
  await expect(karte).toBeVisible();
  await karte.click();

  // 2. Der Einstieg heißt jetzt „Gruppe verwalten" — das Blatt trägt mehr als
  //    Bereiche, also darf die Beschriftung nicht mehr nur von ihnen sprechen.
  const verwalten = page.locator(`button[aria-label="Gruppe ${GROUP_NAME} verwalten"]`);
  await expect(verwalten).toBeVisible();
  await verwalten.click();

  // 3. Unten im Blatt steht „Gruppe entfernen".
  const entfernen = page.getByRole('button', { name: 'Gruppe entfernen' }).first();
  await expect(entfernen).toBeVisible();
  await entfernen.click();

  // 4. Rückfrage davor — sie liegt ÜBER dem Blatt und nennt die Gruppe.
  const rueckfrage = page.getByRole('alertdialog');
  await expect(rueckfrage).toBeVisible();
  await expect(rueckfrage).toContainText(GROUP_NAME);
  await rueckfrage.getByRole('button', { name: 'Gruppe entfernen' }).click();

  // 5. Die Karte ist weg — ohne Neuladen (die Liste horcht auf das Chat-Ereignis).
  await expect(page.getByRole('button', { name: new RegExp(GROUP_NAME) })).toHaveCount(0);

  // 6. Und der Inhalt ist mitgegangen, nicht nur die Karte (R6).
  const rest = await page.evaluate(async (gid) => {
    const { loadGroupMeta, loadGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    const { loadPersistedChats } = await import('/src/app/lib/chats.ts');
    const { loadPinboardEntries } = await import('/src/app/lib/pinboard.ts');
    return {
      meta: loadGroupMeta(gid),
      members: loadGroupMembers(gid).length,
      chats: loadPersistedChats().filter((c) => c.id === gid).length,
      pins: loadPinboardEntries(gid).length,
    };
  }, GROUP_ID);
  expect(rest.meta).toBeNull();
  expect(rest.members).toBe(0);
  expect(rest.chats).toBe(0);
  expect(rest.pins).toBe(0);
});
