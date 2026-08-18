/**
 * Aufgabe 1156 Schritt C — Der Schutz-Antrag wählt MEHRERE FSK-Stufen.
 *
 * Aras' Ansage: „alle FSK müssten separat beantragbar sein, oder alle auf
 * einmal. Nicht mehr nur einer. Maximale FSK nur nach Gründer." Vorher stand
 * dort eine Pillen-Reihe mit EINER Wahl aus 6/12/16 — FSK 0 kam gar nicht vor,
 * und genau das war der Auslöser (ein Haus für die Jüngsten war nicht
 * beantragbar).
 *
 * Geprüft am gerenderten Formular:
 *  1. Die Stufen sind einzeln ankreuzbar, FSK 0 ist dabei.
 *  2. Was über der Obergrenze des Hauses liegt, ERSCHEINT GAR NICHT — kein
 *     ausgegrauter Knopf, kein Hinweis auf Verborgenes (Katalog-Regel 1 in
 *     `Agenten/FSK-Stufen.md`).
 *  3. Der Sammel-Schalter ist der Weg „alle auf einmal".
 *  4. Ohne gewählte Stufe geht kein Antrag raus (der Absende-Knopf bleibt zu).
 *  5. Kennt das Gerät die Obergrenze noch nicht (der Anker hat noch nicht
 *     geantwortet), steht dort nur, was das Haus schon hat — ein Rückfall auf
 *     „alle fünf" böte in diesem Fenster einem Kind FSK 18 an (S10).
 *  6. EAA (R5): Tap-Ziele >= 44 px, die Gruppe ist benannt, der Stand steht als
 *     Text da (Farbe allein trägt nie die Bedeutung).
 */

import { test, expect, type Page } from '@playwright/test';
import { setFskVerified, waitForOwnAccount, waitForSeededSpace } from './seed-account';
import { stableBoundingBox, waitForAppCss } from './stable-box';

const SPACE_ID = `test-space-fskantrag-${Date.now()}`;

/**
 * Ein Haus eines ZWÖLFJÄHRIGEN Gründers: Stufe {12}, beantragbar {0,6,12}.
 * `fskRequestable` ist genau das, was der Anker geantwortet hätte — hier
 * geseedet, damit der Test ohne Server auskommt.
 */
function buildSpace(ownerId: string, fskRequestable?: number[]) {
  const now = new Date().toISOString();
  return {
    id: SPACE_ID,
    name: 'FSK-Antrag Test',
    description: 'Test',
    template: 'school',
    color: 'from-blue-600 via-purple-600 to-indigo-700',
    founderId: ownerId,
    createdAt: now,
    visibility: 'private',
    fsk: 12,
    fskLevels: [12],
    ...(fskRequestable ? { fskRequestable } : {}),
    members: [
      { deviceId: ownerId, displayName: 'Aras', role: 'founder', roles: ['founder'], joinedAt: now },
    ],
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
      absence: true, customRoles: true, fsk: true, publicVisibility: true,
    },
  };
}

async function seedAndOpenFskSection(page: Page, fskRequestable?: number[]) {
  // Der Anker läuft beim Mount für jedes eigene Haus — im Test gibt es keinen
  // Server, also darf er auch nichts überschreiben.
  await page.route('**/whoami/**', route => route.abort());
  await page.route('**/subscription', route => route.abort());
  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');
  const ownerId = await waitForOwnAccount(page);
  const space = buildSpace(ownerId, fskRequestable);
  await page.evaluate(({ space }) => {
    localStorage.setItem('aregoland_spaces', JSON.stringify([space]));
    localStorage.setItem('aregoland_spaces_order', JSON.stringify([space.id]));
  }, { space });
  await setFskVerified(page);
  await page.reload();
  await waitForSeededSpace(page, SPACE_ID);
  await waitForAppCss(page);

  await page.locator('text=Haus').first().click();
  await page.getByText('FSK-Antrag Test').first().click();
  await page.getByText('Einstellungen', { exact: true }).first().click();
  await page.getByText('Schutz-Schalter beantragen', { exact: true }).first().click();
}

/** Die Stufen-Pillen der Mehrfachauswahl (`role="group"` mit ihrem Namen). */
function stufenGruppe(page: Page) {
  return page.getByRole('group', { name: 'Für welche Stufen soll dein Haus offen sein?' });
}

test('Stufen einzeln ankreuzbar, FSK 0 dabei — über der Obergrenze steht nichts', async ({ page }) => {
  test.setTimeout(60_000);
  await seedAndOpenFskSection(page, [0, 6, 12]);

  const gruppe = stufenGruppe(page);
  await expect(gruppe).toBeVisible();

  // Angeboten: 0, 6, 12 — genau die Obergrenze des Hauses.
  for (const stufe of [0, 6, 12]) {
    await expect(gruppe.getByRole('button', { name: `FSK ${stufe}`, exact: true })).toBeVisible();
  }
  // 16 und 18 ERSCHEINEN GAR NICHT — nicht gesperrt, nicht ausgegraut, nicht als
  // Satz daneben (Katalog-Regel 1).
  for (const stufe of [16, 18]) {
    await expect(gruppe.getByRole('button', { name: `FSK ${stufe}`, exact: true })).toHaveCount(0);
  }
  const sektion = page.locator('#spaceFsk, [id="spaceFsk"]');
  await expect(sektion.getByText(/FSK 16|FSK 18|ab 16|ab 18/)).toHaveCount(0);

  // Mehrere gleichzeitig: das ist der Unterschied zur alten Einzelwahl.
  await gruppe.getByRole('button', { name: 'FSK 0', exact: true }).click();
  await gruppe.getByRole('button', { name: 'FSK 6', exact: true }).click();
  await expect(gruppe.getByRole('button', { name: 'FSK 0', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(gruppe.getByRole('button', { name: 'FSK 6', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(gruppe.getByRole('button', { name: 'FSK 12', exact: true })).toHaveAttribute('aria-pressed', 'false');

  // Der Stand steht als TEXT da, nicht nur farbig (0.3).
  await expect(page.getByText('2 von 3 Stufen gewählt')).toBeVisible();
  console.log('✓ 0/6/12 angeboten, 16/18 unsichtbar, zwei Stufen gleichzeitig gewählt');
});

test('„alle auf einmal" über den Sammel-Schalter', async ({ page }) => {
  test.setTimeout(60_000);
  await seedAndOpenFskSection(page, [0, 6, 12]);

  const gruppe = stufenGruppe(page);
  await expect(gruppe).toBeVisible();
  const alle = page.getByRole('switch', { name: 'Alle auswählen' }).first();
  await expect(alle).toBeVisible();

  await alle.click();
  for (const stufe of [0, 6, 12]) {
    await expect(gruppe.getByRole('button', { name: `FSK ${stufe}`, exact: true })).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(page.getByText('3 von 3 Stufen gewählt')).toBeVisible();

  // Und wieder zurück — der Schalter räumt auch weg.
  await alle.click();
  await expect(gruppe.getByRole('button', { name: 'FSK 0', exact: true })).toHaveAttribute('aria-pressed', 'false');
  console.log('✓ Sammel-Schalter setzt alle drei und räumt sie wieder weg');
});

test('ohne gewählte Stufe geht kein Antrag raus', async ({ page }) => {
  test.setTimeout(60_000);
  await seedAndOpenFskSection(page, [0, 6, 12]);

  await page.getByLabel('Name der Institution').fill('Kita Beispiel');
  await page.getByLabel('Offizielle E-Mail-Adresse').fill('kontakt@beispiel.de');
  await page.getByLabel('Begründung').fill('Betreute Gruppe, Kinder ab 6.');

  const senden = page.getByRole('button', { name: 'Antrag absenden' });
  // Alle Pflichtfelder stehen — es fehlt allein die Stufe.
  await expect(senden).toBeDisabled();

  await stufenGruppe(page).getByRole('button', { name: 'FSK 6', exact: true }).click();
  await expect(senden).toBeEnabled();
  console.log('✓ Absende-Knopf bleibt zu, bis eine Stufe gewählt ist');
});

test('ohne Antwort des Ankers steht nur, was das Haus schon hat (S10)', async ({ page }) => {
  test.setTimeout(60_000);
  // Kein `fskRequestable` — dieses Gerät hat die Obergrenze noch nie gehört.
  await seedAndOpenFskSection(page);

  const gruppe = stufenGruppe(page);
  await expect(gruppe).toBeVisible();
  await expect(gruppe.getByRole('button', { name: 'FSK 12', exact: true })).toBeVisible();
  // Kein Rückfall auf „alle fünf": das böte in genau diesem Fenster einem Kind
  // FSK 18 an.
  for (const stufe of [0, 6, 16, 18]) {
    await expect(gruppe.getByRole('button', { name: `FSK ${stufe}`, exact: true })).toHaveCount(0);
  }
  console.log('✓ ohne Anker-Antwort nur die Stufe des Hauses ({12})');
});

test('EAA: Stufen-Pillen benannt, >= 44 px, Sammel-Schalter erreichbar', async ({ page }) => {
  test.setTimeout(60_000);
  await seedAndOpenFskSection(page, [0, 6, 12]);

  const gruppe = stufenGruppe(page);
  await expect(gruppe).toBeVisible();

  const pille = gruppe.getByRole('button', { name: 'FSK 0', exact: true });
  const box = await stableBoundingBox(pille);
  expect(box).not.toBeNull();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(box!.width).toBeGreaterThanOrEqual(44);

  const alle = page.getByRole('switch', { name: 'Alle auswählen' }).first();
  const alleBox = await stableBoundingBox(alle);
  expect(alleBox).not.toBeNull();
  expect(alleBox!.height).toBeGreaterThanOrEqual(44);

  // Tastatur: die Pille nimmt den Fokus und schaltet mit der Leertaste.
  await pille.focus();
  await expect(pille).toBeFocused();
  await page.keyboard.press('Space');
  await expect(pille).toHaveAttribute('aria-pressed', 'true');
  console.log('✓ Tap-Ziele >= 44 px, Gruppe benannt, Tastatur schaltet');
});
