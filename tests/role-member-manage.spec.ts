/**
 * Aufgabe 187k — Weg 2: Rolle öffnen → Mitglieder-Liste der Rolle → hinzufügen/entfernen.
 *
 * Prüft die neue „Mitglieder verwalten"-Ansicht in der Settings-Sektion
 * „Rollen & Rechte" (SpacesScreen):
 *  - Knopf je Rolle (Admin + Custom) öffnet einen Sheet mit Mitglieder-Listen.
 *  - „Hinzufügen" hängt eine Rolle an ein Mitglied (multi-role, addMemberRole).
 *  - „Entfernen" nimmt sie wieder (removeMemberRole, fällt nie unter guest).
 *  - EAA: Add/Remove-Knöpfe haben aria-label, Touch-Ziel >= 44px, sichtbaren
 *    Fokus-Ring; dekorative Avatare/Punkte sind aria-hidden.
 */

import { test, expect, type Page } from '@playwright/test';
import { setFskVerified, waitForOwnAccount, waitForSeededSpace } from './seed-account';
import { stableBoundingBox } from './stable-box';

const SPACE_ID = `test-space-rolemgmt-${Date.now()}`;

function buildSpace(ownerId: string) {
  const now = new Date().toISOString();
  return {
    id: SPACE_ID,
    name: 'Rollen-Verwalten Test',
    description: 'Test',
    template: 'school',
    color: 'from-blue-600 via-purple-600 to-indigo-700',
    identityRule: 'real_name',
    founderId: ownerId,
    createdAt: now,
    visibility: 'private',
    fsk: 18,
    members: [
      { deviceId: ownerId, displayName: 'Aras', role: 'founder', roles: ['founder'], joinedAt: now },
      { deviceId: 'user-berta', displayName: 'Berta', role: 'guest', roles: ['guest'], joinedAt: now },
      { deviceId: 'user-carl', displayName: 'Carl', role: 'admin', roles: ['admin'], joinedAt: now },
    ],
    posts: [],
    channels: [{
      id: `ch-global-${SPACE_ID}`, spaceId: SPACE_ID, name: 'Global', isGlobal: true,
      readRoles: ['founder', 'admin', 'guest'], writeRoles: ['founder', 'admin'],
      public: true, createdAt: now, unreadCount: 0,
    }],
    rooms: [],
    customRoles: [
      {
        id: 'role-lehrer', name: 'Lehrer', color: '#22c55e',
        permissions: {
          inviteMembers: false, removeMembers: false, manageChats: false, postNews: false,
          createEvents: false, viewSettings: false, visibleSettingsSections: [],
          manageSchedule: false, reportAbsence: false, viewAbsenceDetails: false, manageBookingSlots: false,
        },
      },
    ],
    tags: [],
    features: {
      channels: true, rooms: true, tasks: true, events: true, news: true, timetable: true,
      absence: true, customRoles: true, fsk: true, publicVisibility: true, identityRule: true,
    },
  };
}

async function seedAndOpenSpace(page: Page) {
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
  await page.getByText('Rollen-Verwalten Test').first().click();
}

async function memberRoles(page: Page, deviceId: string): Promise<string[]> {
  return page.evaluate((id) => {
    const spaces = JSON.parse(localStorage.getItem('aregoland_spaces') || '[]');
    const m = (spaces[0]?.members ?? []).find((x: { deviceId: string }) => x.deviceId === id);
    return m?.roles ?? [];
  }, deviceId);
}

async function openRolesSection(page: Page) {
  await page.getByText('Einstellungen', { exact: true }).first().click();
  await page.getByText('Rollen & Rechte', { exact: true }).first().click();
}

test('Custom-Rolle: Mitglied hinzufügen und wieder entfernen', async ({ page }) => {
  test.setTimeout(60_000);
  await seedAndOpenSpace(page);
  await openRolesSection(page);

  // „Mitglieder verwalten (0)" auf der Lehrer-Rolle (noch niemand trägt sie).
  await page.getByRole('button', { name: /Mitglieder verwalten/ }).last().click();

  // Sheet offen, Titel nennt die Rolle.
  await expect(page.getByText('Mitglieder der Rolle „Lehrer“')).toBeVisible();

  // Berta der Rolle Lehrer hinzufügen.
  await page.getByRole('button', { name: 'Berta der Rolle „Lehrer“ hinzufügen' }).click();
  // Auf die geschriebene Ablage warten statt auf die Uhr.
  // 2339: no navigation can land during this poll — the only reload is the awaited one in setup,
  // and assigning a role does not navigate.
  await expect.poll(() => memberRoles(page, 'user-berta'), { timeout: 10_000 }).toContain('Lehrer');

  // Jetzt taucht Berta in „Mit dieser Rolle" auf und kann entfernt werden.
  await page.getByRole('button', { name: 'Berta aus der Rolle „Lehrer“ entfernen' }).click();
  await expect.poll(() => memberRoles(page, 'user-berta'), { timeout: 10_000 }).not.toContain('Lehrer');
  const after = await memberRoles(page, 'user-berta');
  expect(after).not.toContain('Lehrer');
  // Letzte Rolle weg → fällt auf guest, nie leer.
  expect(after).toContain('guest');
  console.log('✓ Lehrer-Rolle hinzugefügt und entfernt, Berta fällt auf guest:', after);
});

test('EAA: Add/Remove-Knöpfe benannt, >=44px, Fokus-Ring; Deko aria-hidden', async ({ page }) => {
  test.setTimeout(60_000);
  await seedAndOpenSpace(page);
  await openRolesSection(page);

  await page.getByRole('button', { name: /Mitglieder verwalten/ }).last().click();

  const addBtn = page.getByRole('button', { name: 'Berta der Rolle „Lehrer“ hinzufügen' });
  await expect(addBtn).toBeVisible();

  // Touch-Ziel >= 44px.
  const box = await stableBoundingBox(addBtn);
  expect(box).not.toBeNull();
  expect(box!.height).toBeGreaterThanOrEqual(44);

  // Fokus-Ring-Klassen vorhanden.
  const cls = await addBtn.getAttribute('class');
  expect(cls).toContain('focus-visible:ring-2');

  // Dekoratives Icon im Knopf ist aria-hidden.
  const hiddenIcon = addBtn.locator('svg[aria-hidden="true"]');
  expect(await hiddenIcon.count()).toBeGreaterThan(0);

  // Tastatur-Fokus erreicht den Knopf.
  await addBtn.focus();
  expect(await addBtn.evaluate(el => el === document.activeElement)).toBe(true);

  console.log('✓ EAA: add-Knopf benannt, Höhe', box!.height, 'px, Fokus-Ring + aria-hidden-Icon ok');
});
