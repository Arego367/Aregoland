import { test, expect, type Page } from '@playwright/test';

/**
 * Dauer eines Termins — Wählen und Verwalten sind getrennt
 * (`0 App Module.md` 0.1.32, „Selbst verwaltete Möglichkeiten").
 *
 * Warum es diesen Test gibt: Die Dauer-Liste am Termin tat früher zweierlei
 * gleichzeitig — wählen UND verwalten. An jeder Zeile hing ein Löschen-Kreuz,
 * unten in der Liste ein Anlege-Feld. Ein Löschen-Kreuz mitten in einer
 * Auswahl trifft man beim Tippen versehentlich, und der Vorschlag ist dann
 * still weg. Seit der Trennung liest das Formular die Liste nur noch; gepflegt
 * wird sie in den Kalender-Einstellungen.
 *
 * Geprüft wird am echt gerenderten Formular:
 *   - eigene Vorschläge aus dem Speicher stehen zur Auswahl
 *   - eine Auswahl zieht die „Bis"-Zeit nach und wird so gespeichert
 *   - in der Auswahl gibt es NICHTS zum Löschen und NICHTS zum Anlegen
 *   - „Eigene Dauer …" stellt nur DIESEN Termin ein, ohne etwas zu speichern
 *   - eine von Hand getippte „Bis"-Zeit bleibt der Maßstab
 *   - danach eine Dauer zu wählen überschreibt die getippte Zeit
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

/**
 * Nicht auf einen Host eingrenzen: das Formular rendert über den Dialog-Portal
 * an `body`, nicht in den Mount-Knoten. Die echte App darunter ist ausgeblendet
 * und hat kein zweites „Dauer"/„Bis" — die Namen sind eindeutig.
 */
async function mount(page: Page, presets: number[] = []): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (p) => {
    const m = await import('/tests/event-duration.mount.ts');
    await m.mountEventForm({ presets: p });
  }, presets);
  await page.getByLabel('Dauer', { exact: true }).waitFor();
}

/** Formular mit einem BESTEHENDEN Termin öffnen (Bearbeiten-Modus). */
async function mountExisting(page: Page, initial: Record<string, unknown>): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (ev) => {
    const m = await import('/tests/event-duration.mount.ts');
    await m.mountEventForm({ initial: ev });
  }, initial);
  await page.getByLabel('Dauer', { exact: true }).waitFor();
}

/** Das Dauer-Auswahl-Feld (der geschlossene Knopf). */
const durationField = (page: Page) => page.getByLabel('Dauer', { exact: true });

/** Die „Bis"-Zeit, wie sie im Formular steht. */
const endTime = (page: Page) => page.getByLabel('Bis', { exact: true });

async function savedEvent(page: Page) {
  return page.evaluate(async () => {
    const m = await import('/tests/event-duration.mount.ts');
    return m.readSaved();
  });
}

async function storedPresets(page: Page): Promise<number[]> {
  return page.evaluate(async () => {
    const m = await import('/tests/event-duration.mount.ts');
    return m.readPresets();
  });
}

test('eigene Vorschläge stehen zur Auswahl, eingebaute auch', async ({ page }) => {
  await mount(page, [90]);
  await durationField(page).click();

  // Eingebaut …
  await expect(page.getByRole('menuitemradio', { name: '30 Min', exact: true })).toBeVisible();
  // … und selbst angelegt, in derselben Liste.
  await expect(page.getByRole('menuitemradio', { name: '1 Std 30 Min', exact: true })).toBeVisible();
});

test('eine Dauer wählen zieht die „Bis"-Zeit nach und wird so gespeichert', async ({ page }) => {
  await mount(page);
  // Ohne Titel bleibt „Termin erstellen" gesperrt.
  await page.getByPlaceholder('Titel', { exact: true }).fill('Zahnarzt');
  // Vorgabe ist eine Stunde: 09:00 → 10:00.
  await expect(endTime(page), 'Vorgabe-Dauer kam nicht an').toHaveValue('10:00');

  await durationField(page).click();
  await page.getByRole('menuitemradio', { name: '2 Std', exact: true }).click();
  await expect(page.getByRole('menu'), 'Liste blieb nach der Wahl offen').toBeHidden();

  // 09:00 + 2 Std = 11:00 — die Rechnung ist der ganze Sinn des Feldes.
  await expect(endTime(page), '„Bis" folgt der gewählten Dauer nicht').toHaveValue('11:00');

  await page.getByRole('button', { name: 'Termin erstellen', exact: true }).click();
  expect(await savedEvent(page), 'gespeichert wurde etwas anderes als gewählt')
    .toMatchObject({ startTime: '09:00', duration: '2h' });
});

test('in der Auswahl gibt es nichts zu löschen und nichts anzulegen', async ({ page }) => {
  await mount(page, [90]);
  await durationField(page).click();

  // Die Liste ist der Menü-Baustein (0.1.33) — dort dürfen weder Eingabefelder
  // noch Neben-Knöpfe stehen. Genau das war vorher der Fall.
  const list = page.getByRole('menu');
  await expect(list).toBeVisible();
  expect(await list.locator('input').count(), 'Anlege-Feld steht wieder in der Auswahl').toBe(0);
  expect(await list.locator('button').count(), 'Löschen-Kreuz steht wieder in der Auswahl').toBe(0);
});

test('„Eigene Dauer …" stellt nur diesen Termin ein und speichert nichts', async ({ page }) => {
  await mount(page);
  await durationField(page).click();
  await page.getByRole('menuitemradio', { name: 'Eigene Dauer …', exact: true }).click();

  // Das Dauer-Eingabefeld (0.1.18) klappt daneben auf. Es steht auf „Stunden",
  // weil die Vorgabe (60 Min) glatt in Stunden aufgeht — für eine krumme Dauer
  // schaltet der Nutzer sichtbar auf Minuten um.
  // Das Zahlen-Feld des Dauer-Bausteins ist seit 0.1.31 ein Textfeld, kein
  // `spinbutton` — die Auswahl daneben trägt denselben Namen, ist aber ein Knopf.
  const minutes = page.getByRole('textbox', { name: 'Dauer', exact: true });
  await expect(minutes, 'Dauer-Eingabefeld kam nicht').toBeVisible();
  await page.getByRole('radio', { name: 'Minuten', exact: true }).click();
  await minutes.fill('75');
  await minutes.blur();

  await expect(endTime(page), '„Bis" folgte der eigenen Dauer nicht').toHaveValue('10:15');

  // … aber die 75 Minuten landen NICHT dauerhaft in der Vorschlagsliste. Das
  // ist der Unterschied zu vorher: Verwalten passiert in den Einstellungen.
  expect(await storedPresets(page), 'eine einmalige Dauer wurde als Vorschlag gespeichert').toEqual([]);
});

test('eine von Hand getippte „Bis"-Zeit bleibt der Maßstab', async ({ page }) => {
  await mount(page);
  await endTime(page).fill('09:25');
  await endTime(page).blur();

  // Die getippte Dauer steht danach auch im Dauer-Feld — sonst zeigte es einen
  // anderen Wert an, als der Termin wirklich hat.
  await expect(durationField(page), 'getippte Zeit kam im Dauer-Feld nicht an').toContainText('25 Min');
});

test('eine Dauer nach einer getippten Zeit gewinnt', async ({ page }) => {
  await mount(page);

  // Erst von Hand tippen …
  await endTime(page).fill('09:25');
  await endTime(page).blur();
  await expect(durationField(page)).toContainText('25 Min');

  // … dann doch eine Dauer aus der Liste wählen. Die getippte Zeit muss
  // weichen: bliebe sie stehen, zeigte das Formular 09:25 an und speicherte
  // trotzdem 30 Minuten — zwei Wahrheiten in einem Termin.
  await durationField(page).click();
  await page.getByRole('menuitemradio', { name: '30 Min', exact: true }).click();

  await expect(endTime(page), 'getippte Zeit blieb trotz neuer Dauer stehen').toHaveValue('09:30');
});

// ── Mehrtägige Termine (5.4.4) ──────────────────────────────────────────────
// Dieselbe vier-Felder-Zeile, eine Ebene höher: „Datum" und „Bis-Datum" sind
// die SPANNE, „Uhrzeit" und „Bis" das Tages-Fenster, das an jedem Tag der
// Spanne gilt. Zwei Zusicherungen, die man beim Klicken nicht sieht: ein
// eintägiger Termin speichert weiterhin GAR KEIN End-Datum (sonst trüge jeder
// Termin ab jetzt ein Feld mit sich herum), und eine „Bis"-Zeit vor der
// Startzeit ist kein Tippfehler mehr, sondern der Lauf über Mitternacht.

/** Das Bis-Datum der Spanne. */
const endDateField = (page: Page) => page.getByLabel('Bis-Datum', { exact: true });

test('ohne Bis-Datum bleibt der Termin eintägig — ganz ohne End-Datum', async ({ page }) => {
  await mount(page);
  await page.getByPlaceholder('Titel', { exact: true }).fill('Zahnarzt');

  // Das Feld steht sichtbar da und zeigt den Starttag — das ist der Normalfall.
  // Das Feld zeigt die deutsche Form (der Baustein maskiert), gespeichert wird ISO.
  await expect(endDateField(page), 'Bis-Datum ist nicht mit dem Starttag vorbelegt').toHaveValue('29.07.2026');

  await page.getByRole('button', { name: 'Termin erstellen' }).click();
  const ev = await savedEvent(page);
  expect(ev?.date).toBe('2026-07-29');
  expect(ev?.endDate, 'ein eintägiger Termin darf kein End-Datum speichern').toBeUndefined();
});

test('ein Bis-Datum macht die Spanne — mit einem Satz, was das heißt', async ({ page }) => {
  await mount(page);
  await page.getByPlaceholder('Titel', { exact: true }).fill('Schulung');
  await endDateField(page).fill('31.07.2026');
  await endDateField(page).blur();

  // Der Satz unter den Feldern ist die ganze Erklärung des Modells: drei Tage,
  // jeder von 9 bis 10, die Nächte dazwischen frei.
  await expect(page.getByText(/Geht über 3 Tage/), 'Spannen-Satz fehlt').toBeVisible();

  await page.getByRole('button', { name: 'Termin erstellen' }).click();
  const ev = await savedEvent(page);
  expect(ev?.date).toBe('2026-07-29');
  expect(ev?.endDate, 'Spanne wurde nicht gespeichert').toBe('2026-07-31');
});

test('ein Bis-Datum vor dem Datum lässt sich nicht speichern', async ({ page }) => {
  await mount(page);
  await page.getByPlaceholder('Titel', { exact: true }).fill('Schulung');
  await endDateField(page).fill('27.07.2026');
  await endDateField(page).blur();

  await expect(page.locator('[role="alert"]:not(:empty)'), 'kein Hinweis auf das falsche Bis-Datum').toContainText('Bis-Datum');
  // Speichern gesperrt: ein Termin mit umgekehrter Spanne verschwände lautlos.
  await expect(page.getByRole('button', { name: 'Termin erstellen' })).toBeDisabled();
});

test('das Bis-Datum wandert mit, wenn der Termin umgelegt wird', async ({ page }) => {
  await mount(page);
  await page.getByPlaceholder('Titel', { exact: true }).fill('Schulung');
  await endDateField(page).fill('31.07.2026');
  await endDateField(page).blur();

  // Termin eine Woche nach hinten schieben — die drei Tage bleiben drei Tage.
  await page.getByLabel('Datum', { exact: true }).fill('05.08.2026');
  await page.getByLabel('Datum', { exact: true }).blur();
  await expect(endDateField(page), 'Spannenlänge ging beim Umlegen verloren').toHaveValue('07.08.2026');
});

test('eine „Bis"-Zeit vor der Startzeit heißt über Mitternacht', async ({ page }) => {
  await mount(page);
  await page.getByPlaceholder('Titel', { exact: true }).fill('Nachtschicht');
  await page.getByLabel('Uhrzeit', { exact: true }).fill('20:00');
  await page.getByLabel('Uhrzeit', { exact: true }).blur();
  await endTime(page).fill('06:00');
  await endTime(page).blur();

  // 20:00–06:00 sind 10 Stunden, nicht 0 — früher fiel die Eingabe still weg.
  await expect(durationField(page), 'Fenster über Mitternacht kam nicht an').toContainText('10 Std');
  await expect(page.getByText(/nächsten Tag/), 'Hinweis auf den Folgetag fehlt').toBeVisible();

  await page.getByRole('button', { name: 'Termin erstellen' }).click();
  const ev = await savedEvent(page);
  expect(ev?.customDurationMinutes, 'Dauer über Mitternacht falsch gespeichert').toBe(600);
});

test('Ganztag plus Bis-Datum ist der durchgehende Fall', async ({ page }) => {
  await mount(page);
  await page.getByPlaceholder('Titel', { exact: true }).fill('Urlaub');
  await endDateField(page).fill('31.07.2026');
  await endDateField(page).blur();
  await durationField(page).click();
  await page.getByRole('menuitemradio', { name: 'Ganztägig', exact: true }).click();

  // Ganztag sperrt die Uhrzeiten, das Bis-Datum bleibt bedienbar — sonst gäbe
  // es den durchgehenden Fall (Urlaub, Konferenz) gar nicht.
  await expect(page.getByLabel('Uhrzeit', { exact: true })).toBeDisabled();
  await expect(endDateField(page)).toBeEnabled();
  await expect(page.getByText(/durchgehend über 3 Tage/), 'Ganztag-Spannen-Satz fehlt').toBeVisible();

  await page.getByRole('button', { name: 'Termin erstellen' }).click();
  const ev = await savedEvent(page);
  expect(ev?.duration).toBe('allday');
  expect(ev?.endDate).toBe('2026-07-31');
});

test('beim Bearbeiten bleibt die Spanne erhalten', async ({ page }) => {
  await mountExisting(page, {
    id: 'e1',
    title: 'Schulung',
    date: '2026-08-03',
    endDate: '2026-08-05',
    startTime: '09:00',
    duration: 'custom',
    customDurationMinutes: 480,
    reminder: 'none',
    color: 'blue',
  });

  await expect(endDateField(page), 'Spanne kam beim Bearbeiten nicht an').toHaveValue('05.08.2026');
  await expect(endTime(page)).toHaveValue('17:00');

  // Nur den Titel anfassen und speichern — die Spanne darf dabei nicht wegfallen.
  await page.getByPlaceholder('Titel', { exact: true }).fill('Schulung 2');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  const ev = await savedEvent(page);
  expect(ev?.endDate, 'Spanne ging beim Bearbeiten verloren').toBe('2026-08-05');
});

test('ein durchgehender Termin bleibt durchgehend, wenn man ihn nur öffnet', async ({ page }) => {
  // Aus dem .ics-Import (5.19): Google meint mit einer Spanne immer
  // durchgehend. Das Formular bietet den Modus nicht an — es darf ihn aber auch
  // nicht still in ein Tages-Fenster umdeuten.
  await mountExisting(page, {
    id: 'e2',
    title: 'Konferenz',
    date: '2026-08-03',
    endDate: '2026-08-05',
    spanMode: 'continuous',
    startTime: '09:00',
    duration: 'custom',
    customDurationMinutes: 480,
    reminder: 'none',
    color: 'blue',
  });

  await expect(page.getByText(/Läuft durchgehend über 3 Tage/), 'Durchgehend-Satz fehlt').toBeVisible();
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  const ev = await savedEvent(page);
  expect(ev?.spanMode, 'durchgehend wurde beim Speichern still zum Tages-Fenster').toBe('continuous');
});
