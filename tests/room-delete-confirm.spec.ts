/**
 * Aufgabe 180e — Raum löschen: Sicherheitsabfrage mit Doppel-Bestätigung.
 *
 * Prüft das neue Verhalten in SpacesScreen:
 *  - Leaf-Raum (keine Unter-Räume): Stufe-1-Bestätigung „Raum löschen?" →
 *    „Löschen" entfernt den Raum.
 *  - Raum mit Unter-Räumen: Stufe-1 nennt die Anzahl → „Weiter" → Stufe-2
 *    Doppel-Bestätigung „Willst du es wirklich?" → „Endgültig löschen"
 *    kaskadiert (Raum + Unter-Raum verschwinden).
 */

import { test, expect, type Page } from '@playwright/test';

const SPACE_ID = `test-space-roomdel-${Date.now()}`;

function roomChannel(roomId: string) {
  return {
    id: `ch-sub-${roomId}`, spaceId: SPACE_ID, name: 'Allgemein', isGlobal: false,
    readRoles: ['founder', 'admin', 'guest'], writeRoles: ['founder', 'admin', 'guest'],
    createdAt: new Date().toISOString(), unreadCount: 0,
  };
}

function buildSpace(ownerId: string) {
  const now = new Date().toISOString();
  const parentId = 'room-parent';
  const childId = 'room-child';
  const leafId = 'room-leaf';
  return {
    id: SPACE_ID,
    name: 'Raum-Lösch Test',
    description: 'Test',
    template: 'family',
    color: 'from-blue-600 via-purple-600 to-indigo-700',
    identityRule: 'nickname',
    founderId: ownerId,
    createdAt: now,
    visibility: 'private',
    fsk: 18,
    members: [{ deviceId: ownerId, displayName: 'Aras', role: 'founder', joinedAt: now }],
    posts: [],
    channels: [{
      id: `ch-global-${SPACE_ID}`, spaceId: SPACE_ID, name: 'Global', isGlobal: true,
      readRoles: ['founder', 'admin', 'guest'], writeRoles: ['founder', 'admin', 'guest'],
      createdAt: now, unreadCount: 0,
    }],
    rooms: [
      { id: parentId, spaceId: SPACE_ID, name: 'Eltern-Raum', creatorId: ownerId, memberIds: [ownerId], channels: [roomChannel(parentId)], createdAt: now },
      { id: childId, spaceId: SPACE_ID, name: 'Kind-Raum', creatorId: ownerId, memberIds: [ownerId], channels: [roomChannel(childId)], createdAt: now, parentRoomId: parentId },
      { id: leafId, spaceId: SPACE_ID, name: 'Einzel-Raum', creatorId: ownerId, memberIds: [ownerId], channels: [roomChannel(leafId)], createdAt: now },
    ],
    customRoles: [],
    tags: [],
  };
}

async function setFskVerified(page: Page) {
  // FSK auf verifizierte Stufe 18 setzen und das Live-Update-Event feuern.
  await page.evaluate(() => {
    const fsk = { level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'self' };
    localStorage.setItem('aregoland_fsk', JSON.stringify(fsk));
    window.dispatchEvent(new CustomEvent('aregoland-fsk-updated', { detail: fsk }));
  });
}

async function seedAndOpenSpace(page: Page) {
  // /whoami ist Server-Wahrheitsquelle und würde die lokale FSK mit 0 überschreiben
  // (Test-Konto existiert serverseitig nicht). Offline erzwingen → lokaler Fallback.
  await page.route('**/whoami/**', route => route.abort());
  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');
  // Auf die still erzeugte Identität WARTEN, nicht schlafen — der Boot läuft
  // seit dem Speicher-Umbau asynchron (src/main.tsx); wer VOR der Identität
  // seedet und neu lädt, dem überschreibt createIdentity→initFsk das FSK und
  // das Onboarding fängt jeden Klick ab (Muster wie space-call-buttons.spec).
  await page.waitForFunction(() => !!localStorage.getItem('aregoland_identity'), undefined, { timeout: 20_000 });
  await page.waitForTimeout(1500);
  // Welcome wegklicken — dabei erzeugt die App ihre eigene Identität.
  const verstanden = page.locator('text=Verstanden').first();
  if (await verstanden.isVisible({ timeout: 3000 }).catch(() => false)) await verstanden.click();
  await page.waitForTimeout(500);

  // Echte App-Identität auslesen und den Space mit DIESER ID als Gründer/Creator
  // bauen — sonst fehlen Verwaltungsrechte und der „Raum löschen"-Knopf erscheint nicht.
  const ownerId = await page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_identity') || '{}').deviceId);
  const space = buildSpace(ownerId);
  await page.evaluate(({ space }) => {
    localStorage.setItem('aregoland_spaces', JSON.stringify([space]));
    localStorage.setItem('aregoland_spaces_order', JSON.stringify([space.id]));
  }, { space });
  await setFskVerified(page);
  await page.reload();
  await page.waitForTimeout(1500);
  const verstanden2 = page.locator('text=Verstanden').first();
  if (await verstanden2.isVisible({ timeout: 2000 }).catch(() => false)) await verstanden2.click();
  await setFskVerified(page);
  await page.waitForTimeout(500);

  await page.locator('text=Haus').first().click();
  await page.waitForTimeout(800);
  await page.getByText('Raum-Lösch Test').first().click();
  await page.waitForTimeout(800);
  // In den Chats-Tab, dort liegt die Wurzel-Räume-Liste.
  await page.getByText('Chats', { exact: true }).first().click();
  await page.waitForTimeout(500);
}

async function roomNames(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const spaces = JSON.parse(localStorage.getItem('aregoland_spaces') || '[]');
    return (spaces[0]?.rooms ?? []).map((r: { name: string }) => r.name);
  });
}

test('Leaf-Raum: einfache Bestätigung löscht', async ({ page }) => {
  test.setTimeout(60_000);
  await seedAndOpenSpace(page);

  await page.getByText('Einzel-Raum', { exact: true }).first().click();
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Raum löschen' }).click();

  // Stufe-1-Dialog
  await expect(page.getByText('Raum löschen?')).toBeVisible();
  // Keine Doppel-Bestätigung erwartet → direkter Lösch-Knopf
  await page.getByRole('button', { name: 'Löschen', exact: true }).click();
  await page.waitForTimeout(500);

  const names = await roomNames(page);
  expect(names).not.toContain('Einzel-Raum');
  expect(names).toContain('Eltern-Raum');
  console.log('✓ Leaf-Raum nach einfacher Bestätigung gelöscht. Verbleibend:', names);
});

test('Raum mit Unter-Raum: Doppel-Bestätigung kaskadiert', async ({ page }) => {
  test.setTimeout(60_000);
  await seedAndOpenSpace(page);

  await page.getByText('Eltern-Raum', { exact: true }).first().click();
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Raum löschen' }).click();

  // Stufe 1 nennt die Anzahl der Unter-Räume (1)
  await expect(page.getByText('Raum löschen?')).toBeVisible();
  await expect(page.getByText(/1 Unter-Raum/)).toBeVisible();
  await page.getByRole('button', { name: 'Weiter', exact: true }).click();

  // Stufe 2 — Doppel-Bestätigung
  await expect(page.getByText('Willst du es wirklich?')).toBeVisible();
  await page.getByRole('button', { name: 'Endgültig löschen' }).click();
  await page.waitForTimeout(500);

  const names = await roomNames(page);
  expect(names).not.toContain('Eltern-Raum');
  expect(names).not.toContain('Kind-Raum'); // Kaskade
  console.log('✓ Eltern-Raum + Kind-Raum nach Doppel-Bestätigung gelöscht. Verbleibend:', names);
});

test('Abbrechen in Stufe 1 löscht nichts', async ({ page }) => {
  test.setTimeout(60_000);
  await seedAndOpenSpace(page);

  await page.getByText('Einzel-Raum', { exact: true }).first().click();
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Raum löschen' }).click();
  await expect(page.getByText('Raum löschen?')).toBeVisible();
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  await page.waitForTimeout(300);

  const names = await roomNames(page);
  expect(names).toContain('Einzel-Raum');
  console.log('✓ Abbrechen behält den Raum. Verbleibend:', names);
});
