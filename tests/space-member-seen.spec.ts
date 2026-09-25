/**
 * Lebenszeichen im Haus („zuletzt hier", Deckblatt 903) — echte Oberfläche.
 *
 * Der Smoke-Test (`space-member-seen.smoke.mjs`) sichert Merge, Takt und
 * Empfangs-Härtung ohne Browser. Hier läuft die Strecke, die der Nutzer sieht:
 *
 *  - Der Mitglieder-Tab zeigt pro Person „Zuletzt hier" mit einem Wert in
 *    Alltagsdeutsch — „vor 8 Monaten" bei einem stillen Mitglied, „unbekannt"
 *    bei einem, von dem noch kein Lebenszeichen vorliegt („unbekannt" ist
 *    ausdrücklich NICHT „nie": das Mitglied kann vor der Einführung aktiv
 *    gewesen sein).
 *  - Das bloße Öffnen des Hauses stempelt den eigenen Eintrag — und lässt die
 *    Space-Version in Ruhe. Ein Versions-Bump würde über die Meta-WS-Probe
 *    einen Voll-Sync an alle auslösen; in einem großen Haus funkt sich das
 *    Haus damit bei jedem Öffnen selbst zu (Fan-Out, Card 6.23).
 *  - EAA: Die Zeile ist reiner Text (kein neues Bedien-Element) und liegt im
 *    aufklappbaren Teil, dessen Auf-/Zu-Geste samt `aria-expanded` vom
 *    Baustein kommt. Geprüft wird, dass Beschriftung und Wert als Text im
 *    Zugänglichkeitsbaum stehen — ein Wert ohne Beschriftung wäre für einen
 *    Screenreader eine nackte Zahl.
 */

import { test, expect, type Page } from '@playwright/test';
import { setFskVerified, waitForOwnAccount, waitForSeededSpace } from './seed-account';

const SPACE_ID = `test-space-lastseen-${Date.now()}`;
const DAY = 24 * 60 * 60 * 1000;

function buildSpace(ownerId: string) {
  const now = new Date().toISOString();
  return {
    id: SPACE_ID,
    name: 'Lebenszeichen Test',
    description: 'Test',
    template: 'club',
    color: 'from-blue-600 via-purple-600 to-indigo-700',
    founderId: ownerId,
    createdAt: now,
    visibility: 'private',
    fsk: 18,
    members: [
      { deviceId: ownerId, displayName: 'Aras', role: 'founder', roles: ['founder'], joinedAt: now },
      // Still seit ~8 Monaten — genau der Fall, für den die Anzeige da ist.
      { deviceId: 'user-berta', displayName: 'Berta', role: 'admin', roles: ['admin'], joinedAt: now, lastSeen: new Date(Date.now() - 245 * DAY).toISOString() },
      // Kein Lebenszeichen bekannt.
      { deviceId: 'user-carl', displayName: 'Carl', role: 'admin', roles: ['admin'], joinedAt: now },
    ],
    removedMembers: [],
    posts: [],
    channels: [{
      id: `ch-global-${SPACE_ID}`, spaceId: SPACE_ID, name: 'Global', isGlobal: true,
      readRoles: ['founder', 'admin', 'guest'], writeRoles: ['founder', 'admin'],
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

async function seedAndOpenSpace(page: Page): Promise<string> {
  await page.route('**/whoami/**', route => route.abort());
  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');
  // Auf die still erzeugte Identität WARTEN, nicht schlafen (Muster wie
  // role-member-manage.spec): wer vor der Identität seedet, dem überschreibt
  // der Boot das FSK und das Onboarding fängt jeden Klick ab.
  // Auf den ECHTEN Zustand warten, nicht auf die Uhr: Der App-Start legt die
  // Identität still an und schreibt direkt danach `initFsk()` (Stufe 0,
  // unbestätigt). Wer vor dem Ende dieses Vorgangs seedet, dem räumt `initFsk()`
  // das FSK wieder weg — das Konto ist dann unbestätigt und der
  // Erst-Start-Bildschirm fängt jeden Klick ab. Warum feste Wartezeiten das
  // nicht auffangen: tests/seed-account.ts.
  const ownerId = await waitForOwnAccount(page);
  const space = buildSpace(ownerId);
  await page.evaluate(({ space }) => {
    localStorage.setItem('aregoland_spaces', JSON.stringify([space]));
    localStorage.setItem('aregoland_spaces_order', JSON.stringify([space.id]));
  }, { space });
  await setFskVerified(page);
  await page.reload();
  // Der zweite Start darf das Geseedete nicht wegräumen — nachlesen statt hoffen.
  await waitForSeededSpace(page, SPACE_ID);

  await page.locator('text=Haus').first().click();
  await page.getByText('Lebenszeichen Test').first().click();
  return ownerId;
}

/** Klappt die Zeile eines Mitglieds auf (die Kopfzeile ist der Auf-/Zu-Knopf). */
async function expandMember(page: Page, name: string) {
  await page.getByText(name, { exact: true }).first().click();
}

test('Mitglieder-Tab zeigt „Zuletzt hier" in Alltagsdeutsch', async ({ page }) => {
  test.setTimeout(90_000);
  await seedAndOpenSpace(page);

  await page.getByText('Mitglieder', { exact: true }).first().click();

  // Stilles Mitglied: ~245 Tage → „vor 8 Monaten".
  await expandMember(page, 'Berta');
  await expect(page.getByText('Zuletzt hier').first()).toBeVisible();
  await expect(page.getByText('vor 8 Monaten').first()).toBeVisible();

  // EAA: Beschriftung UND Wert stehen als Text da — ein Wert ohne Beschriftung
  // wäre im Screenreader eine nackte Angabe ohne Bedeutung.
  const labelled = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('div'));
    return rows.some(r => r.children.length === 2
      && r.children[0].textContent?.trim() === 'Zuletzt hier'
      && (r.children[1].textContent?.trim().length ?? 0) > 0);
  });
  expect(labelled).toBe(true);

  // Ohne Stempel: „unbekannt" — NICHT „nie", und keine leere Zeile.
  await expandMember(page, 'Carl');
  await expect(page.getByText('unbekannt').first()).toBeVisible();
});

test('Öffnen stempelt den eigenen Eintrag, ohne die Space-Version zu bumpen', async ({ page }) => {
  test.setTimeout(90_000);
  const ownerId = await seedAndOpenSpace(page);

  // Der Stempel steht — gesetzt allein durchs Öffnen, ohne Zutun.
  // 2339: no navigation can land during this poll — the only reload is the awaited one in setup,
  // and stamping lastSeen does not navigate.
  await expect.poll(async () => page.evaluate((id) => {
    const spaces = JSON.parse(localStorage.getItem('aregoland_spaces') || '[]');
    const m = (spaces[0]?.members ?? []).find((x: { deviceId: string }) => x.deviceId === id);
    return typeof m?.lastSeen === 'string' && Date.now() - Date.parse(m.lastSeen) < 120_000;
  }, ownerId), { timeout: 10_000 }).toBe(true);

  // Und NUR der eigene — fremde Einträge rührt das Öffnen nicht an.
  const foreign = await page.evaluate(() => {
    const spaces = JSON.parse(localStorage.getItem('aregoland_spaces') || '[]');
    const m = (spaces[0]?.members ?? []).find((x: { deviceId: string }) => x.deviceId === 'user-carl');
    return m?.lastSeen ?? null;
  });
  expect(foreign).toBeNull();

  // Die Space-Version bleibt stehen: ein Bump würde über die Meta-WS-Probe
  // einen Voll-Sync an ALLE Mitglieder auslösen.
  const version = await page.evaluate((spaceId) => {
    try {
      const raw = JSON.parse(localStorage.getItem('aregoland_space_versions') || '{}');
      return raw?.[spaceId]?.version ?? 0;
    } catch { return 0; }
  }, SPACE_ID);
  expect(version).toBe(0);
});
