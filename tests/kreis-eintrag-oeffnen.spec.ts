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
  await page.evaluate(({ tage: t, kind, attending: a, titel: tl }) => {
    const me = JSON.parse(localStorage.getItem('aregoland_identity') || '{}');
    localStorage.setItem('aregoland_calendar_events', JSON.stringify(
      t.map((tag, i) => ({
        id: `ev-1329-${i}`, title: `${tl} ${i + 1}`, date: tag, startTime: '15:00',
        duration: '1h', reminder: 'none', color: 'blue',
        invitees: [{ deviceId: kind, displayName: 'Emi', status: 'pending' }],
        organizerDeviceId: me.deviceId, organizerAttending: a[i],
      })),
    ));
  }, { tage, kind: KIND_ID, attending, titel });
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

test('Termin nur fürs Kind: Zeile antippen öffnet den Termin und lässt ihn bearbeiten', async ({ page }) => {
  await bootApp(page);
  await seedGroup(page);
  const tage = [tagIn(2), tagIn(5), tagIn(9)];
  await seedKindTermine(page, tage);
  await oeffneGruppenKarte(page);

  await page.locator('button[aria-label="Termin Zahnarzt Emi 1 öffnen"]').click();
  await expect(page.getByRole('button', { name: 'Bearbeiten', exact: true })).toBeVisible();
  await expect(page.locator('button', { hasText: 'Zahnarzt Emi 1' })).toHaveCount(0);

  // 1) 3347t (3336f, 5.66): nur fürs Kind gestellt — er steht in KEINER eigenen
  //    Ansicht, auch nicht in der Tages-Liste des Alltags.

  // 2) Und das Detail steht offen — mit Bearbeiten UND Entfernen, den beiden
  //    Wegen, die dem Nutzer gefehlt haben. Gemessen wird an den Knöpfen: das
  //    Termin-Detail ist kein `AppDialog`, es hat keine Dialog-Rolle zum
  //    Ansteuern (eigener Befund, eigenes Deckblatt). Beide Knöpfe gibt es
  //    app-weit nur in diesem Detail.
  const bearbeiten = page.getByRole('button', { name: 'Bearbeiten', exact: true });
  await expect(bearbeiten).toBeVisible();
  await expect(page.getByRole('button', { name: 'Entfernen', exact: true })).toBeVisible();

  // 3) Bearbeiten geht wirklich durch bis in den Speicher. „Ich kann die nicht
  //    bearbeiten" ist erst dann beantwortet, wenn die Änderung liegen bleibt.
  await bearbeiten.click();
  // Seit 3693 trägt das Titel-Feld der Termin-Seite nur seine Beschriftung.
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
});

test('„+1 weiterer Eintrag" springt auf den Tag des ersten verdeckten Termins', async ({ page }) => {
  await bootApp(page);
  await seedGroup(page);
  const tage = [tagIn(2), tagIn(5), tagIn(9)];
  // Eigene Termine (ich bin dabei): nur die stehen auch im Kalender, nur sie
  // fallen unter „+N weitere" (3347t, 3336f).
  await seedKindTermine(page, tage, [true, true, true]);
  await oeffneGruppenKarte(page);

  // Die Karte zeigt zwei Zeilen; der dritte Termin liegt unter dem Sammel-Link.
  await expect(page.locator('button[aria-label="Termin Zahnarzt Emi 3 öffnen"]')).toHaveCount(0);
  await page.getByRole('button', { name: /weiterer? Eintrag|weitere Einträge/ }).first().click();

  // Ohne Ziel landete der Sammel-Link auf HEUTE — dort steht Termin 3 nicht.
  await expect(page.locator('button', { hasText: 'Zahnarzt Emi 3' }).first()).toBeVisible();
});

test('Einladung eines Gruppen-Mitglieds: Zeile antippen öffnet den Termin', async ({ page }) => {
  await bootApp(page);
  await seedGroup(page);
  const tag = tagIn(4);
  await page.evaluate(({ tag: t, kind }) => {
    // Vom Kind gestellt, an mich eingeladen: liegt NICHT in den eigenen
    // Terminen, sondern nur in den empfangenen Einladungen.
    localStorage.setItem('aregoland_calendar_invitations', JSON.stringify([{
      eventId: 'inv-1329-a', title: 'Schulfest', date: t, startTime: '17:00',
      duration: '2h', organizerDeviceId: kind, organizerName: 'Emi',
      myStatus: 'pending', receivedAt: new Date().toISOString(),
    }]));
  }, { tag, kind: KIND_ID });
  await oeffneGruppenKarte(page);

  await page.locator('button[aria-label="Termin Schulfest öffnen"]').click();

  // Die RSVP-Knöpfe gibt es nur am Detail einer EMPFANGENEN Einladung — sie
  // beweisen, dass genau dieser Eintrag aufgeschlagen wurde und nicht bloß
  // irgendein Tag. Ohne die Auflösung über `invitations` bliebe die Zeile stumm.
  await expect(page.getByText('Deine Antwort')).toBeVisible();
  // 2842g: die Antwort ist eine Auswahl-Reihe (0.1.15). Vor der ersten Antwort
  // leuchtet keine Pille, und die Zeile darunter sagt, was das heißt.
  const reihe = page.getByRole('radiogroup', { name: 'Deine Antwort' });
  for (const pille of ['Zusagen', 'Vielleicht', 'Absagen']) {
    await expect(reihe.getByRole('radio', { name: pille, exact: true })).toHaveAttribute('aria-checked', 'false');
  }
  await expect(page.getByText('Noch nicht geantwortet')).toBeVisible();
});

test('Eigene Antwort: die gewählte Pille leuchtet, nochmal tippen schickt nichts', async ({ page }) => {
  await bootApp(page);
  await seedGroup(page);
  const tag = tagIn(4);
  await page.evaluate(({ tag: t, kind }) => {
    localStorage.setItem('aregoland_calendar_invitations', JSON.stringify([{
      eventId: 'inv-2842-a', title: 'Elternabend', date: t, startTime: '19:00',
      duration: '1h', organizerDeviceId: kind, organizerName: 'Emi',
      myStatus: 'pending', receivedAt: new Date().toISOString(),
    }]));
  }, { tag, kind: KIND_ID });
  await oeffneGruppenKarte(page);
  await page.locator('button[aria-label="Termin Elternabend öffnen"]').click();

  const reihe = page.getByRole('radiogroup', { name: 'Deine Antwort' });
  const zusagen = reihe.getByRole('radio', { name: 'Zusagen', exact: true });
  await zusagen.click();
  await expect(zusagen).toHaveAttribute('aria-checked', 'true');
  await expect(reihe.getByRole('radio', { name: 'Absagen', exact: true })).toHaveAttribute('aria-checked', 'false');
  // Nie beide Zeilen: mit der Antwort weicht „Noch nicht geantwortet" der Sende-Zeile.
  await expect(page.getByText('Noch nicht geantwortet')).toHaveCount(0);
  await expect(page.locator('[data-sending-state]')).toHaveCount(1);

  const gespeichert = () => page.evaluate(() =>
    JSON.parse(localStorage.getItem('aregoland_calendar_invitations') ?? '[]')
      .find((i: { eventId: string }) => i.eventId === 'inv-2842-a'));
  const vorher = await gespeichert();
  expect(vorher.myStatus).toBe('accepted');
  // Die schon gewählte Pille noch einmal: eine Pille wählt, sie wiederholt
  // nicht — keine zweite Antwort, kein neuer Zeitstempel.
  await page.waitForTimeout(20);
  await zusagen.click();
  expect((await gespeichert()).updatedAt).toBe(vorher.updatedAt);

  // Eine andere Pille antwortet neu.
  await reihe.getByRole('radio', { name: 'Vielleicht', exact: true }).click();
  await expect(reihe.getByRole('radio', { name: 'Vielleicht', exact: true })).toHaveAttribute('aria-checked', 'true');
  expect((await gespeichert()).myStatus).toBe('maybe');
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

test('3347t: ein nur fürs Kind gestellter Termin bleibt als eigene Zeile, statt unter „+N weitere" zu verschwinden', async ({ page }) => {
  await bootApp(page);
  await seedGroup(page);
  // Zwei eigene Termine vorne, der nur-fürs-Kind-Termin als dritter.
  await seedKindTermine(page, [tagIn(2), tagIn(5), tagIn(9)], [true, true, false]);
  await oeffneGruppenKarte(page);
  await expect(page.locator('button[aria-label="Termin Zahnarzt Emi 3 öffnen"]')).toBeVisible();
  await expect(page.getByRole('button', { name: /weiterer? Eintrag|weitere Einträge/ })).toHaveCount(0);
  // Und die Zeile führt zu ihm: das Detail mit Bearbeiten.
  await page.locator('button[aria-label="Termin Zahnarzt Emi 3 öffnen"]').click();
  await expect(page.getByRole('button', { name: 'Bearbeiten', exact: true })).toBeVisible();
});

test('3347t: die Monats-Ansicht zeigt den eigenen Termin, den nur fürs Kind gestellten nicht', async ({ page }) => {
  await bootApp(page);
  await seedGroup(page);
  // Beide HEUTE, damit sie im sichtbaren Monat stehen.
  await seedKindTermine(page, [tagIn(0), tagIn(0)], [true, false], 'Monatstermin');
  await page.goto('/');
  await page.getByTestId('dashboard-tile-calendar').click();
  await page.getByRole('tab', { name: 'Monat', exact: true }).click();
  await expect(page.getByText('Monatstermin 1').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Monatstermin 2')).toHaveCount(0);
});
