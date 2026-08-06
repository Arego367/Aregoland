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
  await page.waitForFunction(() => !!localStorage.getItem('aregoland_identity'), undefined, { timeout: 20_000 });
  await page.waitForTimeout(1500);
  const verstanden = page.locator('text=Verstanden').first();
  if (await verstanden.isVisible({ timeout: 3000 }).catch(() => false)) await verstanden.click();
  await page.waitForTimeout(500);

  const ownerId = await page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_identity') || '{}').deviceId);
  const space = buildSpace(ownerId);
  await page.evaluate(({ space }) => {
    localStorage.setItem('aregoland_spaces', JSON.stringify([space]));
    localStorage.setItem('aregoland_spaces_order', JSON.stringify([space.id]));
    const fsk = { level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'self' };
    localStorage.setItem('aregoland_fsk', JSON.stringify(fsk));
  }, { space });
  await page.reload();
  await page.waitForTimeout(1500);
  const verstanden2 = page.locator('text=Verstanden').first();
  if (await verstanden2.isVisible({ timeout: 2000 }).catch(() => false)) await verstanden2.click();
  await page.waitForTimeout(500);

  await page.locator('text=Haus').first().click();
  await page.waitForTimeout(800);
  await page.getByText('Rollen Test').first().click();
  await page.waitForTimeout(1000);
  await page.getByText('Mitglieder', { exact: true }).first().click();
  await page.waitForTimeout(800);
  return ownerId;
}

/** Mitglieder-Karte aufklappen — die Kopfzeile schaltet um, also nur wenn zu. */
async function expandMember(page: Page, name: string) {
  const header = page.locator('button[aria-expanded]').filter({ hasText: name }).first();
  if ((await header.getAttribute('aria-expanded')) !== 'true') {
    await header.click();
    await page.waitForTimeout(500);
  }
}

/** Im Feld „Rolle zuweisen" der aufgeklappten Karte eine Rolle wählen. */
async function assignRole(page: Page, name: string, role: string) {
  await expandMember(page, name);
  await page.getByRole('button', { name: 'Rolle zuweisen' }).first().click();
  await page.waitForTimeout(400);
  await page.getByRole('menuitemradio', { name: role, exact: true }).click();
  await page.waitForTimeout(600);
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

  const berta = (await roster(page)).find((m: { id: string }) => m.id === 'user-berta');
  expect(berta.role).toBe('guest');
  expect(berta.roles).toEqual(['guest']);

  // Der eigentliche Fehler aus 1004: sofort sah man die neue Rolle, nach dem
  // Neuladen stand die alte wieder da.
  await page.reload();
  await page.waitForTimeout(2000);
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
  await page.waitForTimeout(600);
  const carlVorher = (await roster(page)).find((m: { id: string }) => m.id === 'user-carl');
  expect(carlVorher.roles).toEqual(['admin', 'Lehrer']);

  // Und mit Bestätigen wird ersetzt — auch über einen Neustart hinweg.
  await assignRole(page, 'Carl', 'Gast');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Rolle zuweisen' }).click();
  await page.waitForTimeout(800);
  await page.reload();
  await page.waitForTimeout(2000);
  const carl = (await roster(page)).find((m: { id: string }) => m.id === 'user-carl');
  expect(carl.role).toBe('guest');
  expect(carl.roles).toEqual(['guest']);
});
