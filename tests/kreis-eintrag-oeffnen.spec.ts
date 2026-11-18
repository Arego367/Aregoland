/**
 * Kreis → eine Zeile der Gruppen-Karte antippen öffnet IHREN Eintrag.
 *
 * Der Befund (Deckblatt 1329): „Ich habe mehrere Termine in der Gruppe erstellt.
 * Aber ich kann die nicht bearbeiten. Wenn ein Termin nicht an mich zugewiesen
 * ist, kann ich das nicht mehr anklicken. Das wars dann."
 *
 * Die Zeile war ein Knopf und trug „Termin … öffnen" als Beschriftung — sie
 * öffnete aber nur den Kalender, und der stand auf HEUTE. Ein Termin an einem
 * anderen Tag war über die Gruppe damit gar nicht mehr erreichbar: kein Detail,
 * kein Bearbeiten, kein Entfernen. Wer den Termin nur fürs Kind gestellt hat,
 * hatte ausser dieser Zeile keinen Weg dorthin.
 *
 * Geprüft wird der ECHTE Klickpfad in der laufenden App — genau das, was kein
 * Smoke-Test sieht: dass jede Zeile ihr Ziel mitträgt, dass die Kette Zeile →
 * Prop → App.tsx → CalendarScreen wirklich hängt, und dass am Ende wirklich
 * bearbeitet werden kann. Eine vergessene Prop wäre hier ein stiller Klick ins
 * Leere: nichts stürzt ab, es passiert nur nichts.
 *
 * Die vier Zeilen-Arten der Karte gehen getrennt durch, weil sie verschiedene
 * Wege nehmen: Termin und Einladung über den Termin-Deep-Link (Tag + Detail),
 * Aufgabe und Liste über den Eintrags-Deep-Link (Alltag-Editor). Die Einladung
 * hat ihren eigenen Test, weil sie NICHT in den eigenen Terminen liegt — sie
 * wird erst aus `invitations` aufgelöst; fällt diese Auflösung weg, bleibt die
 * Zeile stumm, während die drei anderen weiter gehen.
 *
 * 3347t (after 3336f, 5.66): a appointment set ONLY for the others
 * (`organizerAttending: false`) stands in no own view — not in the day list,
 * not in the month, not under the card's „+N weitere" (that opens the
 * calendar, where it does not stand). The card keeps it as its own row, and
 * that row is the one way to it: its detail opens and edits. A normal own
 * appointment of the group goes on as before.
 *
 * 4699 (card 0.1.121): a group shows only its own appointments (by their
 * group id) — a received invitation carries none and stands in no group. Its
 * creator taps a row and gets „Termin bearbeiten" at once; „+N weitere" is
 * gone, the card scrolls. In Alltag a group's appointment stands only by the
 * stage „Im Alltag anzeigen" (default „Keine").
 *
 * Läuft als:  npx playwright test tests/kreis-eintrag-oeffnen.spec.ts
 */

import { test, expect, type Page } from '@playwright/test';

const GROUP_ID = 'group-1329-eintrag';
const GROUP_NAME = 'Familie Wilkat';
const KIND_ID = 'AL-KIND-EMI';

/** Tag in N Tagen als YYYY-MM-DD — nie heute, sonst prüft der Tages-Sprung nichts. */
function tagIn(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** App mit Identität hochfahren (Aufbau wie `group-remove-kreis.spec.ts`). */
async function bootApp(page: Page): Promise<void> {
  // Hinter der Test-Adresse steht nur Vite, kein Signaling-Server.
  await page.route('**/identity/id-taken*', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }),
  );
  await page.route('**/identity/revocation-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }),
  );
  // Wer eine Widerrufs-Attrappe braucht, braucht immer auch die Stilllegungs-
  // Attrappe daneben — sonst laufen die Konsolen-Prüfungen in denselben 404.
  await page.route('**/identity/suspension-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }),
  );

  await page.goto('/');
  await page.evaluate(async () => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Aras Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' });
  });
}

/** Gruppe mit einem Kind darin — über die echten Schreib-Wege, kein Handbau. */
async function seedGroup(page: Page): Promise<void> {
  await page.evaluate(async ({ gid, gname, kind }) => {
    const { saveGroupMeta, saveGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    const { savePersistedChat } = await import('/src/app/lib/chats.ts');
    const { setGroupAreasEnabled } = await import('/src/app/lib/group-areas.ts');
    saveGroupMeta({ id: gid, name: gname, createdAt: new Date().toISOString() });
    saveGroupMembers(gid, [{ deviceId: kind, displayName: 'Emi', role: 'member' }]);
    savePersistedChat({
      id: gid, name: gname, avatarUrl: '', isGroup: true, lastMessage: '',
      roomId: gid, time: '10:00', sortKey: Date.now(), unreadCount: 0,
    });
    setGroupAreasEnabled(gid, ['events', 'tasks', 'lists'], 'self');
  }, { gid: GROUP_ID, gname: GROUP_NAME, kind: KIND_ID });
}

/**
 * Drei Termine, die ALLE nur dem Kind zugewiesen sind (`organizerAttending:
 * false`) und an drei verschiedenen späteren Tagen liegen — genau der Fall aus
 * dem Befund. Zwei stehen in der Karte, der dritte fällt unter „+1 weiterer".
 */
async function seedKindTermine(page: Page, tage: string[], attending: boolean[] = tage.map(() => false), titel = 'Zahnarzt Emi'): Promise<void> {
  await page.evaluate(({ tage: t, kind, attending: a, titel: tl, gid }) => {
    const me = JSON.parse(localStorage.getItem('aregoland_identity') || '{}');
    localStorage.setItem('aregoland_calendar_events', JSON.stringify(
      t.map((tag, i) => ({
        id: `ev-1329-${i}`, title: `${tl} ${i + 1}`, date: tag, startTime: '15:00',
        duration: '1h', reminder: 'none', color: 'blue',
        invitees: [{ deviceId: kind, displayName: 'Emi', status: 'pending' }],
        organizerDeviceId: me.deviceId, organizerAttending: a[i], groupId: gid,
      })),
    ));
  }, { tage, kind: KIND_ID, attending, titel, gid: GROUP_ID });
}

/**
 * Eine geteilte Aufgabe (mit Fälligkeit an einem SPÄTEREN Tag) und eine geteilte
 * Liste — beide nur dem Kind zugewiesen, wie die Termine oben.
 */
async function seedAufgabeUndListe(page: Page): Promise<void> {
  await page.evaluate(({ faellig, kind, gid }) => {
    // 4698 (0.1.119): a group task belongs to its group by its group id.
    localStorage.setItem('aregoland_tasks', JSON.stringify([{
      id: 'task-1329', title: 'Turnbeutel packen', status: 'open', dueDate: faellig,
      createdAt: new Date().toISOString(), groupId: gid,
      invitedMembers: [{ deviceId: kind, displayName: 'Emi' }],
    }]));
    localStorage.setItem('aregoland_task_lists', JSON.stringify([{
      id: 'list-1329', title: 'Schulsachen', createdAt: new Date().toISOString(),
      invitedMembers: [{ deviceId: kind, displayName: 'Emi' }],
    }]));
  }, { faellig: tagIn(3), kind: KIND_ID, gid: GROUP_ID });
}

/** Kreis öffnen und die Gruppen-Karte aufklappen. */
async function oeffneGruppenKarte(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-kreis"]', { state: 'visible' });
  await page.click('[data-testid="dashboard-tile-kreis"]');
  // Der Klick fällt sonst in die Aufklapp-Bewegung: der Knopf bekommt den Fokus,
  // die Karte öffnet nie. Darum klicken, bis der Bereichs-Kopf wirklich steht.
  await expect(async () => {
    await page.getByRole('button', { name: new RegExp(GROUP_NAME) }).first().click();
    await expect(page.locator(`button[aria-label="Termin in ${GROUP_NAME} anlegen"]`))
      .toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 20_000 });
}

test('Termin nur fürs Kind: der Ersteller tippt die Zeile an und bearbeitet ihn sofort', async ({ page }) => {
  await bootApp(page);
  await seedGroup(page);
  const tage = [tagIn(2), tagIn(5), tagIn(9)];
  await seedKindTermine(page, tage);
  await oeffneGruppenKarte(page);

  // 4699: no detail card in between — „Termin bearbeiten" at once.
  await page.locator('button[aria-label="Termin Zahnarzt Emi 1 öffnen"]').click();
  await expect(page.getByRole('heading', { name: 'Termin bearbeiten' })).toBeVisible();
  // „Für wen" is the task's part; „Ich bin selbst dabei" is gone.
  await expect(page.getByText('Ich bin selbst dabei')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Löschen' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Duplizieren' })).toBeVisible();

  // Bearbeiten geht wirklich durch bis in den Speicher.
  const titel = page.getByRole('textbox', { name: 'Titel' }).first();
  await expect(titel).toBeVisible();
  await titel.fill('Zahnarzt Emi verschoben');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();

  await expect(async () => {
    const gespeichert = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('aregoland_calendar_events') || '[]'));
    expect(gespeichert.find((e: { id: string }) => e.id === 'ev-1329-0')?.title)
      .toBe('Zahnarzt Emi verschoben');
  }).toPass({ timeout: 10_000 });
  // Saving returns to the group.
  await expect(page.locator('button[aria-label="Termin Zahnarzt Emi verschoben öffnen"]')).toBeVisible();
});

test('4699: die Karte hat kein „+N weitere" mehr — alle kommenden stehen, der Rest scrollt', async ({ page }) => {
  await bootApp(page);
  await seedGroup(page);
  await seedKindTermine(page, [tagIn(2), tagIn(5), tagIn(9), tagIn(12)], [true, true, true, false]);
  await oeffneGruppenKarte(page);
  await expect(page.getByRole('button', { name: /weiterer? Eintrag|weitere Einträge/ })).toHaveCount(0);
  await expect(page.locator('button[aria-label="Termin Zahnarzt Emi 4 öffnen"]')).toHaveCount(1);
});

test('4699: ein Termin ohne Gruppe und eine empfangene Einladung stehen in keiner Gruppe', async ({ page }) => {
  await bootApp(page);
  await seedGroup(page);
  const tag = tagIn(4);
  await page.evaluate(({ tag: t, kind }) => {
    const me = JSON.parse(localStorage.getItem('aregoland_identity') || '{}');
    // Ein eigener Termin, nur für mich, ohne Gruppe (Aras 4939b: „Kinoabend").
    localStorage.setItem('aregoland_calendar_events', JSON.stringify([{
      id: 'ev-4699-own', title: 'Kinoabend', date: t, startTime: '20:00',
      duration: '2h', reminder: 'none', color: 'blue', organizerDeviceId: me.deviceId,
    }]));
    // Vom Kind gestellt, an mich eingeladen: trägt keine Gruppe.
    localStorage.setItem('aregoland_calendar_invitations', JSON.stringify([{
      eventId: 'inv-1329-a', title: 'Schulfest', date: t, startTime: '17:00',
      duration: '2h', organizerDeviceId: kind, organizerName: 'Emi',
      myStatus: 'pending', receivedAt: new Date().toISOString(),
    }]));
  }, { tag, kind: KIND_ID });
  await oeffneGruppenKarte(page);
  await expect(page.getByText('Keine kommenden Termine')).toBeVisible();
  await expect(page.locator('button[aria-label="Termin Kinoabend öffnen"]')).toHaveCount(0);
  await expect(page.locator('button[aria-label="Termin Schulfest öffnen"]')).toHaveCount(0);
});

test('Aufgaben-Karte öffnet dem Ersteller den Aufgaben-Editor', async ({ page }) => {
  await bootApp(page);
  await seedGroup(page);
  await seedAufgabeUndListe(page);
  await oeffneGruppenKarte(page);

  // 4698: the one task card — its creator taps it to edit.
  await page.getByRole('button', { name: '„Turnbeutel packen“ öffnen' }).click();
  // Seit 3694 eine eigene Seite unter dem App-Kopf, kein Dialog mehr.
  await expect(page.getByRole('heading', { name: 'Aufgabe bearbeiten' })).toBeVisible();
});

test('Listen-Zeile öffnet den Listen-Editor', async ({ page }) => {
  await bootApp(page);
  await seedGroup(page);
  await seedAufgabeUndListe(page);
  await oeffneGruppenKarte(page);

  await page.locator('button[aria-label="Liste Schulsachen öffnen"]').click();
  await expect(page.getByRole('heading', { name: 'Liste bearbeiten' })).toBeVisible();
});

test('3347t: ein nur fürs Kind gestellter Termin bleibt als eigene Zeile und öffnet zum Bearbeiten', async ({ page }) => {
  await bootApp(page);
  await seedGroup(page);
  // Zwei eigene Termine vorne, der nur-fürs-Kind-Termin als dritter.
  await seedKindTermine(page, [tagIn(2), tagIn(5), tagIn(9)], [true, true, false]);
  await oeffneGruppenKarte(page);
  await expect(page.locator('button[aria-label="Termin Zahnarzt Emi 3 öffnen"]')).toBeVisible();
  await page.locator('button[aria-label="Termin Zahnarzt Emi 3 öffnen"]').click();
  await expect(page.getByRole('heading', { name: 'Termin bearbeiten' })).toBeVisible();
});

test('4699/5004: im Monat steht ein Gruppen-Termin nach „Im Alltag anzeigen" — voreingestellt „Nur meine" ohne den nur fürs Kind gestellten, „Keine" ohne alle', async ({ page }) => {
  await bootApp(page);
  await seedGroup(page);
  // Beide HEUTE, damit sie im sichtbaren Monat stehen.
  await seedKindTermine(page, [tagIn(0), tagIn(0)], [true, false], 'Monatstermin');
  await page.goto('/');
  await page.getByTestId('dashboard-tile-calendar').click();
  await page.getByRole('tab', { name: 'Monat', exact: true }).click();
  // 5004: preset „Nur meine" — the own one stands, the one set only for the child not.
  await expect(page.getByRole('tab', { name: 'Monat', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('Monatstermin 1').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Monatstermin 2')).toHaveCount(0);
  // „Keine": no appointment of the group in Alltag.
  await page.evaluate(async (gid) => {
    const { setGroupEventPlace } = await import('/src/app/lib/task-places.ts');
    setGroupEventPlace(gid, { stage: 'none' });
  }, GROUP_ID);
  await expect(page.getByText('Monatstermin 1')).toHaveCount(0, { timeout: 15_000 });
});

test('4699as: „Für alle sichtbar" macht aus einem Teil-Termin kein „Alle" — die Zeile zeigt die Eingeladenen', async ({ page }) => {
  await bootApp(page);
  await seedGroup(page);
  await page.evaluate(async ({ gid, kind, tag }) => {
    const { saveGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    saveGroupMembers(gid, [
      { deviceId: kind, displayName: 'Emi', role: 'member' },
      { deviceId: 'AL-KARIN-4699', displayName: 'Karin', role: 'member' },
    ]);
    const me = JSON.parse(localStorage.getItem('aregoland_identity') || '{}');
    // Invited: Emi only; Karin may only see it (the visibility switch on).
    localStorage.setItem('aregoland_calendar_events', JSON.stringify([{
      id: 'ev-4699as', title: 'Elternabend', date: tag, startTime: '17:00',
      duration: '1h', reminder: 'none', color: 'blue',
      invitees: [{ deviceId: kind, displayName: 'Emi', status: 'pending' }],
      viewers: ['AL-KARIN-4699'],
      organizerDeviceId: me.deviceId, organizerAttending: true, groupId: gid,
    }]));
  }, { gid: GROUP_ID, kind: KIND_ID, tag: tagIn(3) });
  await oeffneGruppenKarte(page);
  const row = page.locator('button[aria-label="Termin Elternabend öffnen"]');
  await expect(row).toBeVisible();
  await expect(row.locator('[data-audience]')).toHaveCount(1);
  await expect(row.locator('[data-audience] .sr-only')).toHaveText('Emi');
  await expect(row.getByText('Alle', { exact: true })).toHaveCount(0);
});
