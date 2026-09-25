/**
 * Inaktive Haus-Mitglieder aufräumen (Deckblatt 903) — echte Oberfläche.
 *
 * Der Smoke-Test (`space-member-cleanup.smoke.mjs`) sichert Auswahl, Guards und
 * Roster-Rechnung ohne Browser. Hier läuft die Strecke, die der Gründer sieht:
 *
 *  - Der Knopf steht im Mitglieder-Tab, das Blatt listet die Stillen mit ihrem
 *    „Zuletzt hier" und lässt pro Person wählen.
 *  - Gründer und Erbfolge stehen nicht in der Liste; wer kein Lebenszeichen
 *    hat, steht in einem eigenen Abschnitt mit eigener Erklärung.
 *  - „Entfernen" wirkt wirklich (samt Tombstone), „Gast" wirkt wirklich — und
 *    zwar so, dass es einen NEUSTART überlebt. Das ist der Kern: wer nur die
 *    abgeleitete Primär-Rolle setzt, dessen Herabstufung dreht die
 *    Rollen-Normalisierung beim nächsten Laden zurück.
 *
 *  - EAA: Die Auswahl-Reihe je Person trägt einen Screenreader-Namen, der die
 *    PERSON nennt — sonst klingen in einer Liste alle Reihen gleich („Behalten,
 *    Gast, Entfernen" dreimal hintereinander, ohne zu wissen, für wen).
 *    Tap-Ziele der Pillen ≥ 44 px.
 */

import { test, expect, type Page } from '@playwright/test';
import { setFskVerified, waitForOwnAccount, waitForSeededSpace } from './seed-account';
import { stableBoundingBox } from './stable-box';

const SPACE_ID = `test-space-cleanup-${Date.now()}`;
const DAY = 24 * 60 * 60 * 1000;

function buildSpace(ownerId: string) {
  const now = new Date().toISOString();
  const seen = (days: number) => new Date(Date.now() - days * DAY).toISOString();
  return {
    id: SPACE_ID,
    name: 'Aufräum Test',
    description: 'Test',
    template: 'club',
    color: 'from-blue-600 via-purple-600 to-indigo-700',
    founderId: ownerId,
    createdAt: now,
    visibility: 'private',
    fsk: 18,
    members: [
      { deviceId: ownerId, displayName: 'Aras', role: 'founder', roles: ['founder'], joinedAt: now, lastSeen: seen(400) },
      { deviceId: 'user-erika', displayName: 'Erika', role: 'admin', roles: ['admin'], joinedAt: now, lastSeen: seen(300) },
      { deviceId: 'user-berta', displayName: 'Berta', role: 'admin', roles: ['admin'], joinedAt: now, lastSeen: seen(245) },
      { deviceId: 'user-carl', displayName: 'Carl', role: 'admin', roles: ['admin', 'Lehrer'], joinedAt: now, lastSeen: seen(300) },
      { deviceId: 'user-dora', displayName: 'Dora', role: 'admin', roles: ['admin'], joinedAt: now, lastSeen: seen(2) },
      { deviceId: 'user-emil', displayName: 'Emil', role: 'admin', roles: ['admin'], joinedAt: now },
    ],
    removedMembers: [],
    posts: [],
    channels: [{
      id: `ch-global-${SPACE_ID}`, spaceId: SPACE_ID, name: 'Global', isGlobal: true,
      readRoles: ['founder', 'admin', 'guest'], writeRoles: ['founder', 'admin'],
      public: true, createdAt: now, unreadCount: 0,
    }],
    rooms: [],
    customRoles: [{
      id: 'role-lehrer', name: 'Lehrer', color: '#22c55e',
      permissions: {
        inviteMembers: false, removeMembers: false, manageChats: false, postNews: false,
        createEvents: false, viewSettings: false, visibleSettingsSections: [],
        manageSchedule: false, reportAbsence: false, viewAbsenceDetails: false, manageBookingSlots: false,
      },
    }],
    tags: [],
    features: {
      channels: true, rooms: true, tasks: true, events: true, news: true, timetable: true,
      absence: true, customRoles: true, fsk: true, publicVisibility: true, identityRule: true,
    },
  };
}

async function seedAndOpenMembers(page: Page): Promise<string> {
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
  await page.getByText('Aufräum Test').first().click();
  await page.getByText('Mitglieder', { exact: true }).first().click();
  return ownerId;
}

async function openCleanup(page: Page) {
  await page.getByRole('button', { name: 'Inaktive aufräumen' }).first().click();
}

/** Wählt in der Reihe einer Person die Aktion. */
async function choose(page: Page, name: string, action: string) {
  const pille = page.getByRole('radiogroup', { name: `Was soll mit ${name} passieren?` })
    .getByRole('radio', { name: action, exact: true });
  await pille.click();
  // Die gesetzte Auswahl ist der Zustand, auf den es ankommt — nicht eine Frist.
  await expect(pille).toBeChecked();
}

async function roster(page: Page) {
  return page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('aregoland_spaces') || '[]');
    return {
      members: (s[0]?.members ?? []).map((m: { deviceId: string; role: string; roles?: string[] }) => ({ id: m.deviceId, role: m.role, roles: m.roles })),
      removed: (s[0]?.removedMembers ?? []).map((r: { deviceId: string }) => r.deviceId),
    };
  });
}

test('Aufräum-Blatt zeigt die Stillen, schont den Gründer', async ({ page }) => {
  test.setTimeout(90_000);
  await seedAndOpenMembers(page);
  await openCleanup(page);

  // Vorgabe 6 Monate: Berta (245 T) und Carl (300 T) sind drin, Dora (2 T) nicht.
  await expect(page.getByRole('radiogroup', { name: 'Was soll mit Berta passieren?' })).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: 'Was soll mit Carl passieren?' })).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: 'Was soll mit Dora passieren?' })).toHaveCount(0);

  // Der Gründer steht nicht zur Wahl — obwohl er am längsten still ist.
  await expect(page.getByRole('radiogroup', { name: 'Was soll mit Aras passieren?' })).toHaveCount(0);
  // 1617: Erika stand bis dahin in der Erbfolge und war damit unantastbar. Die
  // Erbfolge ist ausgebaut — sie steht jetzt wie jede andere Verwalterin da.
  await expect(page.getByRole('radiogroup', { name: 'Was soll mit Erika passieren?' })).toBeVisible();
  // Der Hinweis „… ist geschützt und steht nicht zur Wahl" steht hier NICHT — und
  // das ist richtig: gezählt wird nur, wer sonst im Blatt stünde. Aras ist zwar
  // geschützt (Gründer und eigenes Gerät), aber sein Lebenszeichen wird beim
  // Öffnen des Hauses frisch gestempelt, also wäre er ohnehin nicht gelistet.
  // Bis 1617 stand der Hinweis da, weil Erika als Erbin geschützt UND 300 Tage
  // still war; die Erbfolge ist ausgebaut. Die Zählung selbst misst
  // `tests/space-member-cleanup.smoke.mjs` mit beiden Fällen.
  await expect(page.getByText(/(ist|sind) geschützt und (steht|stehen) nicht zur Wahl/)).toHaveCount(0);

  // Wer kein Lebenszeichen hat, steht getrennt und mit eigener Erklärung da.
  await expect(page.getByText('Ohne Lebenszeichen')).toBeVisible();
  await expect(page.getByText(/nur, dass wir es nicht wissen/)).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: 'Was soll mit Emil passieren?' })).toBeVisible();

  // EAA: Die Pillen halten ihr Tap-Ziel.
  const pille = page.getByRole('radiogroup', { name: 'Was soll mit Berta passieren?' }).getByRole('radio').first();
  const box = await stableBoundingBox(pille);
  expect(box!.height).toBeGreaterThanOrEqual(44);
});

test('Zeitraum filtert nur die Ansicht', async ({ page }) => {
  test.setTimeout(90_000);
  await seedAndOpenMembers(page);
  await openCleanup(page);

  // 1 Jahr: niemand ist so lange still (der Älteste ist 300 Tage weg).
  await page.getByRole('radio', { name: '1 Jahr', exact: true }).click();
  await expect(page.getByText('Niemand war so lange nicht mehr hier.')).toBeVisible();
  // Der Topf „ohne Lebenszeichen" hängt NICHT am Zeitraum.
  await expect(page.getByRole('radiogroup', { name: 'Was soll mit Emil passieren?' })).toBeVisible();

  // Und der Roster ist unberührt — Ansehen ändert nichts.
  const r = await roster(page);
  expect(r.members).toHaveLength(6);
  expect(r.removed).toHaveLength(0);
});

test('Entfernen und Herabstufen wirken — und überleben einen Neustart', async ({ page }) => {
  test.setTimeout(120_000);
  await seedAndOpenMembers(page);
  await openCleanup(page);

  await choose(page, 'Berta', 'Entfernen');
  await choose(page, 'Carl', 'Gast');
  await page.getByRole('button', { name: '2 Änderungen übernehmen' }).click();
  // Auf die geschriebene Ablage warten statt auf die Uhr.
  // 2339: no navigation can land during this poll — the reloads are the test's own and awaited, and
  // applying the cleanup does not navigate.
  await expect.poll(() => roster(page).then(r => r.removed), { timeout: 15_000 }).toContain('user-berta');

  const nachher = await roster(page);
  expect(nachher.members.map(m => m.id)).not.toContain('user-berta');
  expect(nachher.removed).toContain('user-berta');
  const carl = nachher.members.find(m => m.id === 'user-carl');
  expect(carl?.role).toBe('guest');
  // Der Kern: die ROLLEN-LISTE, nicht nur die abgeleitete Primär-Rolle.
  expect(carl?.roles).toEqual(['guest']);

  // Neustart: die Rollen-Normalisierung darf die Herabstufung nicht zurückdrehen.
  await page.reload();
  // Erst wenn die App wirklich wieder oben ist, hat die Rollen-Normalisierung
  // laufen KÖNNEN — vorher belegt ein Blick in die Ablage gar nichts. Anker ist
  // hier das Haus selbst, nicht die Startseiten-Kachel: Nach einem Neustart
  // mitten im Test stellt die App den zuletzt offenen Bildschirm wieder her,
  // die Startseite kommt gar nicht mehr.
  await expect(page.getByText('Aufräum Test').first()).toBeVisible({ timeout: 20_000 });
  const nachNeustart = await roster(page);
  const carl2 = nachNeustart.members.find(m => m.id === 'user-carl');
  expect(carl2?.role).toBe('guest');
  expect(nachNeustart.members.map(m => m.id)).not.toContain('user-berta');
});
