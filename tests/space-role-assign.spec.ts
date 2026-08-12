/**
 * Rolle zuweisen im Mitglieder-Tab (Deckblatt 1004) — echte Oberfläche.
 *
 * Der Smoke-Test (`space-role-assign.smoke.mjs`) sichert die Rechnung ohne
 * Browser. Hier läuft die Strecke, die der Gründer wirklich vor sich hat:
 *
 *  - Feld „Rolle zuweisen" in der aufgeklappten Mitglieder-Karte, eine Rolle
 *    wählen — und die neue Rolle steht nach einem NEUSTART immer noch da. Das
 *    ist der Kern: wer nur die abgeleitete Primär-Rolle schreibt, dessen
 *    Zuweisung dreht die Rollen-Normalisierung beim nächsten Laden zurück.
 *  - Wer nur eine Rolle trägt (der Normalfall), wird nicht gefragt.
 *  - Wer mehrere trägt, wird gefragt, BEVOR eine davon wegfällt — und ein
 *    Abbruch lässt den Roster unangetastet.
 *
 *  - EAA: Die beiden Knöpfe der Rückfrage halten ihr Tap-Ziel (≥ 44 px) und
 *    tragen einen Namen; der Dialog nennt die Rolle, die verloren geht, im
 *    Text — nicht nur farblich.
 */

import { test, expect, type Page } from '@playwright/test';
import { setFskVerified, waitForOwnAccount, waitForSeededSpace } from './seed-account';
import { stableBoundingBox } from './stable-box';

const SPACE_ID = `test-space-roleassign-${Date.now()}`;

function buildSpace(ownerId: string) {
  const now = new Date().toISOString();
  return {
    id: SPACE_ID,
    name: 'Rollen Test',
    description: 'Test',
    template: 'club',
    color: 'from-blue-600 via-purple-600 to-indigo-700',
    founderId: ownerId,
    createdAt: now,
    visibility: 'private',
    fsk: 18,
    heirOrder: [],
    members: [
      { deviceId: ownerId, displayName: 'Aras', role: 'founder', roles: ['founder'], joinedAt: now },
      // Eine Rolle → Zuweisen läuft ohne Rückfrage durch.
      { deviceId: 'user-berta', displayName: 'Berta', role: 'admin', roles: ['admin'], joinedAt: now },
      // Zwei Rollen → die Rückfrage muss kommen, sonst fiele „Lehrer" lautlos weg.
      { deviceId: 'user-carl', displayName: 'Carl', role: 'admin', roles: ['admin', 'Lehrer'], joinedAt: now },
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
  await page.getByText('Rollen Test').first().click();
  await page.getByText('Mitglieder', { exact: true }).first().click();
  return ownerId;
}

/** Mitglieder-Karte aufklappen — die Kopfzeile schaltet um, also nur wenn zu. */
async function expandMember(page: Page, name: string) {
  const header = page.locator('button[aria-expanded]').filter({ hasText: name }).first();
  if ((await header.getAttribute('aria-expanded')) !== 'true') {
    await header.click();
    // Aufgeklappt ist ein ablesbarer Zustand — darauf warten, nicht auf eine Frist.
    await expect(header).toHaveAttribute('aria-expanded', 'true');
  }
}

/** Im Feld „Rolle zuweisen" der aufgeklappten Karte eine Rolle wählen. */
async function assignRole(page: Page, name: string, role: string) {
  await expandMember(page, name);
  await page.getByRole('button', { name: 'Rolle zuweisen' }).first().click();
  await page.getByRole('menuitemradio', { name: role, exact: true }).click();
}

async function roster(page: Page) {
  return page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('aregoland_spaces') || '[]');
    return (s[0]?.members ?? []).map((m: { deviceId: string; role: string; roles?: string[] }) =>
      ({ id: m.deviceId, role: m.role, roles: m.roles }));
  });
}

test('Eine Rolle: Zuweisen läuft ohne Rückfrage — und überlebt einen Neustart', async ({ page }) => {
  test.setTimeout(90_000);
  await seedAndOpenMembers(page);

  await assignRole(page, 'Berta', 'Gast');

  // Wer nur eine Rolle trägt, wird nicht gefragt — der einfache Wechsel
  // Admin → Gast ist genau das, was das Feld verspricht.
  await expect(page.getByRole('alertdialog')).toHaveCount(0);

  // Auf die geschriebene Ablage warten statt auf die Uhr.
  await expect
    .poll(() => roster(page).then(r => r.find((m: { id: string }) => m.id === 'user-berta')?.role), { timeout: 10_000 })
    .toBe('guest');
  const berta = (await roster(page)).find((m: { id: string }) => m.id === 'user-berta');
  expect(berta.role).toBe('guest');
  expect(berta.roles).toEqual(['guest']);

  // Der eigentliche Fehler aus 1004: sofort sah man die neue Rolle, nach dem
  // Neuladen stand die alte wieder da.
  await page.reload();
  // Erst wenn die App wirklich wieder oben ist, hat die Rollen-Normalisierung
  // laufen KÖNNEN — vorher belegt ein Blick in die Ablage gar nichts. Nach einem
  // Neustart mitten im Test stellt die App den zuletzt offenen Bildschirm wieder
  // her, darum das Haus als Anker statt der Startseiten-Kachel.
  await expect(page.getByText('Rollen Test').first()).toBeVisible({ timeout: 20_000 });
  const nachNeustart = (await roster(page)).find((m: { id: string }) => m.id === 'user-berta');
  expect(nachNeustart.role).toBe('guest');
  expect(nachNeustart.roles).toEqual(['guest']);
});

test('Mehrere Rollen: die Rückfrage nennt, was wegfällt — Abbruch ändert nichts', async ({ page }) => {
  test.setTimeout(90_000);
  await seedAndOpenMembers(page);

  await assignRole(page, 'Carl', 'Gast');

  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Andere Rollen fallen weg')).toBeVisible();
  // Die verlorene Rolle steht im Text, nicht nur als Farbe/Andeutung.
  await expect(dialog.getByText(/Lehrer/)).toBeVisible();

  // EAA: beide Knöpfe halten ihr Tap-Ziel.
  const abbrechen = dialog.getByRole('button', { name: 'Abbrechen' });
  const zuweisen = dialog.getByRole('button', { name: 'Rolle zuweisen' });
  expect((await stableBoundingBox(abbrechen))!.height).toBeGreaterThanOrEqual(44);
  expect((await stableBoundingBox(zuweisen))!.height).toBeGreaterThanOrEqual(44);

  // Abbrechen lässt den Roster unangetastet.
  await abbrechen.click();
  // Der geschlossene Dialog ist das beobachtbare Ende der Aktion. Eine feste
  // Wartezeit wäre hier besonders tückisch: Sie soll belegen, dass NICHTS
  // passiert — und je schneller die Maschine, desto weniger belegt sie.
  await expect(dialog).toHaveCount(0);
  const carlVorher = (await roster(page)).find((m: { id: string }) => m.id === 'user-carl');
  expect(carlVorher.roles).toEqual(['admin', 'Lehrer']);

  // Und mit Bestätigen wird ersetzt — auch über einen Neustart hinweg.
  await assignRole(page, 'Carl', 'Gast');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Rolle zuweisen' }).click();
  // Erst wenn die Änderung wirklich in der Ablage steht, darf neu geladen werden
  // — sonst wirft das Neuladen einen noch nicht geschriebenen Wert weg, und der
  // Test scheitert an einer Zusicherung, die gar nicht gebrochen ist.
  await expect
    .poll(() => roster(page).then(r => r.find((m: { id: string }) => m.id === 'user-carl')?.role), { timeout: 10_000 })
    .toBe('guest');
  await page.reload();
  await expect(page.getByText('Rollen Test').first()).toBeVisible({ timeout: 20_000 });
  const carl = (await roster(page)).find((m: { id: string }) => m.id === 'user-carl');
  expect(carl.role).toBe('guest');
  expect(carl.roles).toEqual(['guest']);
});
