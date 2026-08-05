import { test, expect, type Page } from '@playwright/test';

/**
 * Dauer eines Termins — Wählen und Verwalten sind getrennt
 * (`0 App Modul.md` 0.1.32, „Selbst verwaltete Möglichkeiten").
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
