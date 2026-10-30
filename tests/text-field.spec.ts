import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Das kanonische Eingabefeld aus `0 App Module.md` 0.1.37 — der Baustein, der die
 * roh in die Seiten geschriebenen `<input>`/`<textarea>` ablöst.
 *
 * Warum es diesen Test gibt: Beim rohen Feld erledigte der Browser Beschriftung,
 * Fehler-Ansage, Antipp-Größe und den Augen-Schalter entweder selbst oder gar
 * nicht — und jede Seite baute den Rest neu. Jetzt leistet das der eine
 * Baustein, und am Code sieht man nicht, ob es im echten DOM auch greift.
 *
 * Geprüft wird am gerenderten Baustein:
 *   - die sichtbare Beschriftung hängt wirklich am Feld (Klick fokussiert)  → WCAG 1.3.1
 *   - ein Feld ohne sichtbare Beschriftung trägt einen Namen                → WCAG 4.1.2
 *   - Hilfs- und Fehlerzeile hängen per `aria-describedby`, Fehler zusätzlich
 *     mit `aria-invalid` — und trägt neben der Gefahr-Farbe ein Symbol       → EAA 0.3
 *   - Feld, Augen-Schalter und Leeren-Kreuz sind ≥ 44×44 px                  → EAA
 *   - der Fokus ist sichtbar (die Hülle bekommt einen Ring)                  → WCAG 2.4.7
 *   - Passwort: Augen-Schalter wechselt Sichtbarkeit UND Beschriftung, per
 *     Tastatur auslösbar, der Fokus bleibt stehen                            → WCAG 2.1.1
 *   - Suche: Kreuz erscheint nur bei Inhalt, leert und gibt den Fokus zurück
 *   - Mehrzeilig wächst mit dem Text und scrollt ab `maxRows`
 *   - Datum/Uhrzeit: KEIN natives `type="date"`/`type="time"`, von Hand tippbar,
 *     eigener Auswähler per Maus und Tastatur, Wert bleibt maschinenlesbar
 *   - Vorschläge: KEIN natives `<datalist>`, Liste erst ab dem ersten Zeichen,
 *     Treffer unabhängig von Groß-/Kleinschreibung und Umlaut-Schreibweise,
 *     der getippte Text bleibt beim Durchgehen stehen, Übernahme per Eingabe
 *     und per Klick, Esc lässt den Text wie er ist, Combobox-Rollen + Ansage
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

const HOST = '#text-field-test-host';

async function mount(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/text-field.mount.ts');
    await m.mountTextFields();
  });
  await page.locator(HOST).getByLabel('Anzeigename').waitFor();
}

/** Was der Baustein wirklich nach außen gemeldet hat. */
async function fired(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const m = await import('/tests/text-field.mount.ts');
    return m.readFired();
  });
}

/** Der Text, auf den `aria-describedby` eines Feldes zeigt. */
async function describedText(page: Page, label: string): Promise<string> {
  return page.getByLabel(label).evaluate((el) => {
    const ids = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
    return ids
      .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
      .join(' ')
      .trim();
  });
}

test.describe('Eingabefeld (0.1.37)', () => {
  test.beforeEach(async ({ page }) => {
    await mount(page);
  });

  test('Beschriftung hängt am Feld und Tippen kommt an', async ({ page }) => {
    const field = page.getByLabel('Anzeigename');

    // Klick auf die Beschriftung landet im Feld — das geht nur mit echter
    // `<label htmlFor>`-Verbindung, nicht mit einem danebenstehenden Text.
    await page.locator(HOST).getByText('Anzeigename').click();
    await expect(field).toBeFocused();

    await field.fill('Mira');
    await expect(field).toHaveValue('Mira');
    expect(await fired(page)).toContain('name:Mira');
  });

  test('Feld ohne sichtbare Beschriftung trägt trotzdem einen Namen', async ({ page }) => {
    await expect(page.getByLabel('Kontakte durchsuchen')).toHaveValue('Suchbegriff');
  });

  test('Hilfszeile hängt per aria-describedby am Feld', async ({ page }) => {
    expect(await describedText(page, 'Anzeigename')).toBe('So sehen dich andere.');
  });

  test('Fehler: aria-invalid, beschreibender Text, Gefahr-Rolle plus Symbol', async ({ page }) => {
    const field = page.getByLabel('E-Mail');
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(await describedText(page, 'E-Mail')).toBe('Das ist keine gültige Adresse.');

    const message = page.locator(HOST).getByText('Das ist keine gültige Adresse.');
    await expect(message).toBeVisible();

    // Farbe allein trägt nie die Bedeutung (0.3): neben der Gefahr-Farbe steht
    // ein Symbol, und die Fehlerzeile hat NICHT dieselbe Farbe wie die Hilfszeile.
    const errorRow = page.locator(`${HOST} [role="alert"]:not(:empty)`);
    await expect(errorRow.locator('svg')).toHaveCount(1);

    const errorColor = await errorRow.evaluate((el) => getComputedStyle(el).color);
    const hintColor = await page
      .locator(HOST)
      .getByText('So sehen dich andere.')
      .evaluate((el) => getComputedStyle(el).color);
    expect(errorColor, 'Fehlerzeile trägt nicht die Gefahr-Rolle').not.toBe(hintColor);
  });

  test('Tap-Ziele: Feld, Augen-Schalter und Leeren-Kreuz ≥ 44 px', async ({ page }) => {
    const field = await stableBoundingBox(page.getByLabel('Anzeigename'));
    expect(field.height, 'Eingabefeld unter 44 px hoch').toBeGreaterThanOrEqual(44);

    const eye = await stableBoundingBox(page.getByRole('button', { name: 'Passwort anzeigen' }));
    expect(eye.height, 'Augen-Schalter unter 44 px hoch').toBeGreaterThanOrEqual(44);
    expect(eye.width, 'Augen-Schalter unter 44 px breit').toBeGreaterThanOrEqual(44);

    const clear = await stableBoundingBox(page.getByRole('button', { name: 'Suche leeren' }));
    expect(clear.height, 'Leeren-Kreuz unter 44 px hoch').toBeGreaterThanOrEqual(44);
    expect(clear.width, 'Leeren-Kreuz unter 44 px breit').toBeGreaterThanOrEqual(44);
  });

  test('Fokus ist sichtbar — die Hülle bekommt einen Ring', async ({ page }) => {
    const shell = page.getByLabel('Anzeigename').locator('xpath=..');
    const before = await shell.evaluate((el) => getComputedStyle(el).boxShadow);

    await page.getByLabel('Anzeigename').focus();
    const after = await shell.evaluate((el) => getComputedStyle(el).boxShadow);

    expect(after, 'Fokus zeichnet keinen sichtbaren Ring').not.toBe(before);
    expect(after).not.toBe('none');
  });

  test('Passwort: Augen-Schalter wechselt Sichtbarkeit und Beschriftung', async ({ page }) => {
    // `exact`, sonst fängt „Passwort" auch den Schalter „Passwort anzeigen".
    const field = page.getByLabel('Passwort', { exact: true });
    await expect(field).toHaveAttribute('type', 'password');

    await page.getByRole('button', { name: 'Passwort anzeigen' }).click();
    await expect(field).toHaveAttribute('type', 'text');
    await expect(page.getByRole('button', { name: 'Passwort verbergen' })).toBeVisible();

    await page.getByRole('button', { name: 'Passwort verbergen' }).click();
    await expect(field).toHaveAttribute('type', 'password');
  });

  test('Passwort: Augen-Schalter ist mit der Tastatur bedienbar', async ({ page }) => {
    const field = page.getByLabel('Passwort', { exact: true });
    await field.focus();

    // Nächster Halt in der Tab-Reihenfolge ist der Schalter im selben Feld.
    await page.keyboard.press('Tab');
    const eye = page.getByRole('button', { name: 'Passwort anzeigen' });
    await expect(eye).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(field).toHaveAttribute('type', 'text');
    // Der Fokus bleibt auf dem Schalter — er verschwindet nicht, und ein
    // wegspringender Fokus wäre für Tastatur-Nutzer eine Überraschung.
    await expect(page.getByRole('button', { name: 'Passwort verbergen' })).toBeFocused();

    await page.keyboard.press('Space');
    await expect(field).toHaveAttribute('type', 'password');
  });

  test('Suche: Kreuz leert das Feld und gibt den Fokus zurück', async ({ page }) => {
    const field = page.getByLabel('Kontakte durchsuchen');
    await page.getByRole('button', { name: 'Suche leeren' }).click();

    await expect(field).toHaveValue('');
    await expect(field).toBeFocused();
    // Bei leerem Feld gibt es nichts zu leeren — das Kreuz ist weg.
    await expect(page.getByRole('button', { name: 'Suche leeren' })).toHaveCount(0);
    expect(await fired(page)).toContain('query:');
  });

  test('Mehrzeilig wächst mit dem Text und scrollt ab maxRows', async ({ page }) => {
    const note = page.getByLabel('Notiz');
    const start = await stableBoundingBox(note);

    await note.fill('Zeile eins\nZeile zwei\nZeile drei');
    const grown = await stableBoundingBox(note);
    expect(grown.height, 'Mehrzeiliges Feld wächst nicht mit').toBeGreaterThan(start.height);

    await note.fill(Array.from({ length: 12 }, (_, i) => `Zeile ${i + 1}`).join('\n'));
    const capped = await stableBoundingBox(note);
    expect(capped.height, 'Feld wächst über maxRows hinaus').toBeLessThan(grown.height * 3);

    const scrolls = await note.evaluate((el) => {
      const area = el as HTMLTextAreaElement;
      return area.scrollHeight > area.clientHeight && getComputedStyle(area).overflowY === 'auto';
    });
    expect(scrolls, 'Feld deckelt, scrollt aber nicht — Text wäre unerreichbar').toBe(true);
  });

  test('Datum und Uhrzeit sind KEINE nativen Felder', async ({ page }) => {
    // Wären es `type="date"`/`type="time"`, führe das Betriebssystem seinen
    // eigenen Auswähler hoch — Systemfarben, Systemschrift, taub gegen das
    // Erscheinungsbild. Genau das ist der Grund für den Eigenbau (0.1.37).
    await expect(page.getByLabel('Geburtstag')).toHaveAttribute('type', 'text');
    await expect(page.getByLabel('Startzeit')).toHaveAttribute('type', 'text');
  });

  test('Datum: zeigt in der Sprach-Reihenfolge, meldet maschinenlesbar', async ({ page }) => {
    const field = page.getByLabel('Geburtstag');
    // Deutsch: TT.MM.JJJJ — nach außen bleibt es YYYY-MM-DD.
    await expect(field).toHaveValue('13.03.2026');

    await field.fill('');
    await field.pressSequentially('01022027');
    await expect(field).toHaveValue('01.02.2027');
    expect(await fired(page)).toContain('day:2027-02-01');
  });

  test('Datum: unmögliches Datum wird nicht gemeldet und beim Verlassen zurückgestellt', async ({ page }) => {
    const field = page.getByLabel('Geburtstag');
    await field.fill('');
    await field.pressSequentially('31022026');
    await expect(field).toHaveValue('31.02.2026');

    // Den 31. Februar gibt es nicht — er darf nicht nach außen gehen.
    expect(await fired(page)).not.toContain('day:2026-02-31');

    await field.blur();
    // Beim Verlassen steht wieder das, was wirklich gespeichert ist.
    await expect(field).not.toHaveValue('31.02.2026');
  });

  test('Datum: eigener Auswähler setzt den Tag', async ({ page }) => {
    await page.getByRole('button', { name: 'Datum wählen' }).click();
    const sheet = page.getByRole('dialog', { name: 'Datum wählen' });
    await expect(sheet).toBeVisible();
    // Monatsraster wie im Kalender-Modul: Kopfzeile mit Monat und Jahr.
    await expect(sheet.getByText('März 2026')).toBeVisible();

    const day = sheet.getByRole('button', { name: /20\. März 2026/ });
    const box = await stableBoundingBox(day);
    expect(box.height, 'Tag-Zelle unter 44 px hoch').toBeGreaterThanOrEqual(44);

    await day.click();
    await expect(sheet).toBeHidden();
    await expect(page.getByLabel('Geburtstag')).toHaveValue('20.03.2026');
    expect(await fired(page)).toContain('day:2026-03-20');
  });

  test('Datum: der Auswähler ist mit der Tastatur bedienbar', async ({ page }) => {
    await page.getByRole('button', { name: 'Datum wählen' }).click();
    const sheet = page.getByRole('dialog', { name: 'Datum wählen' });
    await sheet.getByRole('button', { name: /13\. März 2026/ }).focus();

    // Pfeil runter = eine Woche weiter, Pfeil rechts = ein Tag weiter.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await expect(sheet.getByRole('button', { name: /21\. März 2026/ })).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(page.getByLabel('Geburtstag')).toHaveValue('21.03.2026');
  });

  test('Uhrzeit: tippbar, geprüft und über den Auswähler wählbar', async ({ page }) => {
    const field = page.getByLabel('Startzeit');
    await expect(field).toHaveValue('07:05');

    await field.fill('');
    await field.pressSequentially('2130');
    await expect(field).toHaveValue('21:30');
    expect(await fired(page)).toContain('time:21:30');

    // 25:99 gibt es nicht — nichts geht nach außen.
    await field.fill('');
    await field.pressSequentially('2599');
    expect(await fired(page)).not.toContain('time:25:99');
    await field.blur();

    await page.getByRole('button', { name: 'Uhrzeit wählen' }).click();
    const sheet = page.getByRole('dialog', { name: 'Uhrzeit wählen' });
    await expect(sheet).toBeVisible();

    const hour = sheet.getByRole('listbox', { name: 'Stunden' }).getByRole('option', { name: '09' });
    const box = await stableBoundingBox(hour);
    expect(box.height, 'Stunden-Eintrag unter 44 px hoch').toBeGreaterThanOrEqual(44);
    await hour.click();
    await expect(hour).toHaveAttribute('aria-selected', 'true');

    await sheet.getByRole('listbox', { name: 'Minuten' }).getByRole('option', { name: '45' }).click();
    await expect(field).toHaveValue('09:45');
    expect(await fired(page)).toContain('time:09:45');
  });

  test('Uhrzeit: jede Ziffer behält ihren Platz (4123)', async ({ page }) => {
    const field = page.getByLabel('Startzeit');
    await field.fill('');
    await field.pressSequentially('1035');
    await expect(field).toHaveValue('10:35');
    expect(await fired(page)).toContain('time:10:35');

    // Die 0 löschen: nur ihr Platz wird leer, nichts rückt nach (vorher „13:5").
    await field.evaluate((el: HTMLInputElement) => el.setSelectionRange(2, 2));
    await page.keyboard.press('Backspace');
    await expect(field).toHaveValue('1_:35');
    expect(await fired(page)).not.toContain('time:13:5');

    // Die getippte Ziffer füllt den Platz an der Marke und springt über den Doppelpunkt.
    await page.keyboard.type('3');
    await expect(field).toHaveValue('13:35');
    expect(await fired(page)).toContain('time:13:35');
    expect(await field.evaluate((el: HTMLInputElement) => el.selectionStart)).toBe(3);

    // Entfernen leert den Platz hinter der Marke; überschreiben statt einschieben.
    await page.keyboard.press('Delete');
    await expect(field).toHaveValue('13:_5');
    await page.keyboard.type('4');
    await expect(field).toHaveValue('13:45');
    expect(await fired(page)).toContain('time:13:45');

    // Eine halbe Uhrzeit wird beim Verlassen auf den letzten Wert zurückgestellt.
    await page.keyboard.press('Backspace');
    await expect(field).toHaveValue('13:_5');
    await field.blur();
    await expect(field).toHaveValue('13:45');
  });

  test('Vorschläge: keine native Vorschlagsliste, und sie geht erst ab dem ersten Zeichen auf', async ({ page }) => {
    await mount(page);
    const field = page.locator(HOST).getByLabel('Mahlzeit');

    // Das native `<datalist>` fährt die Liste des Betriebssystems hoch — genau
    // das löst der Baustein ab (0.1.37).
    expect(await page.locator(HOST).locator('datalist').count(), 'natives <datalist> im DOM').toBe(0);
    await expect(field).not.toHaveAttribute('list', /./);

    // Leeres Feld: nichts geht auf, auch nicht beim Antippen.
    await field.click();
    await expect(page.getByRole('listbox', { name: 'Vorschläge' })).toHaveCount(0);
    await expect(field).toHaveAttribute('aria-expanded', 'false');

    // Erstes Zeichen öffnet.
    await field.pressSequentially('Nud');
    const list = page.getByRole('listbox', { name: 'Vorschläge' });
    await expect(list).toBeVisible();
    await expect(field).toHaveAttribute('aria-expanded', 'true');
    await expect(field).toHaveAttribute('aria-autocomplete', 'list');
    await expect(list.getByRole('option')).toHaveCount(2);

    // Die Trefferzahl wird angesagt — sonst merkt die Sprachausgabe nichts.
    await expect(page.locator(HOST).getByText('2 Vorschläge')).toHaveCount(1);

    // Ohne Treffer bleibt die Liste weg — keine leere Liste.
    await field.fill('Zwiebelkuchen');
    await expect(page.getByRole('listbox', { name: 'Vorschläge' })).toHaveCount(0);
    await expect(field).toHaveAttribute('aria-expanded', 'false');
  });

  test('Vorschläge: Treffer unabhängig von Groß/Klein und Umlaut-Schreibweise', async ({ page }) => {
    await mount(page);
    const field = page.locator(HOST).getByLabel('Mahlzeit');

    // „muesli" muss „Müsli" finden — sonst sucht nur, wer die Umlaut-Taste trifft.
    await field.click();
    await field.pressSequentially('muesli');
    const list = page.getByRole('listbox', { name: 'Vorschläge' });
    await expect(list.getByRole('option')).toHaveCount(1);
    await expect(list.getByRole('option').first()).toContainText('Müsli');

    // Und andersherum, mit Großbuchstaben mitten drin.
    await field.fill('');
    await field.pressSequentially('SALAT');
    await expect(list.getByRole('option')).toHaveCount(1);
    await expect(list.getByRole('option').first()).toContainText('Nudelsalat');
  });

  test('Vorschläge: jede Zeile ist mindestens 44 px hoch und die Fundstelle steht halbfett da', async ({ page }) => {
    await mount(page);
    const field = page.locator(HOST).getByLabel('Mahlzeit');
    await field.click();
    await field.pressSequentially('Nudel');

    const first = page.getByRole('listbox', { name: 'Vorschläge' }).getByRole('option').first();
    const box = await stableBoundingBox(first);
    expect(box.height, 'Vorschlags-Zeile unter 44 px hoch').toBeGreaterThanOrEqual(44);

    // Die Fundstelle trägt eine eigene Auszeichnung — nicht nur Farbe (0.3).
    const bold = first.locator('.font-semibold');
    await expect(bold).toHaveText('Nudel');
  });

  test('Vorschläge: Ab/Auf lassen den getippten Text stehen, Eingabe übernimmt', async ({ page }) => {
    await mount(page);
    const field = page.locator(HOST).getByLabel('Mahlzeit');
    await field.click();
    await field.pressSequentially('Nud');

    // Der Fokus bleibt IM Feld — die Liste ist kein Menü (0.1.37).
    await page.keyboard.press('ArrowDown');
    await expect(field).toBeFocused();
    // Vorausgefüllt wird nie: der getippte Text bleibt unangetastet.
    await expect(field).toHaveValue('Nud');

    const list = page.getByRole('listbox', { name: 'Vorschläge' });
    const options = list.getByRole('option');
    await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true');
    const activeId = await field.getAttribute('aria-activedescendant');
    expect(activeId, 'aria-activedescendant zeigt nicht auf die hervorgehobene Zeile')
      .toBe(await options.nth(0).getAttribute('id'));

    await page.keyboard.press('ArrowDown');
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(field).toHaveValue('Nud');

    // Eingabe übernimmt den hervorgehobenen Vorschlag.
    await page.keyboard.press('Enter');
    await expect(field).toHaveValue('Nudelsalat');
    expect(await fired(page)).toContain('meal:Nudelsalat');
    await expect(page.getByRole('listbox', { name: 'Vorschläge' })).toHaveCount(0);
  });

  test('Vorschläge: Klick übernimmt und gibt den Fokus ins Feld zurück, Esc lässt den Text stehen', async ({ page }) => {
    await mount(page);
    const field = page.locator(HOST).getByLabel('Mahlzeit');
    await field.click();
    await field.pressSequentially('Nudel');

    await page.getByRole('listbox', { name: 'Vorschläge' }).getByRole('option').first().click();
    await expect(field).toHaveValue('Nudelauflauf');
    // Sonst säße der Fokus auf einer Zeile, die gerade verschwindet.
    await expect(field).toBeFocused();

    // Esc schließt nur die Liste — der Text bleibt, wie er ist.
    await field.fill('');
    await field.pressSequentially('Nud');
    await expect(page.getByRole('listbox', { name: 'Vorschläge' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('listbox', { name: 'Vorschläge' })).toHaveCount(0);
    await expect(field).toHaveValue('Nud');
  });

  test('Vorschläge nur, wo es welche gibt — ein gewöhnliches Feld ist keine Combobox', async ({ page }) => {
    await mount(page);
    // Ein Feld ohne `suggestions` darf der Sprachausgabe keine Liste versprechen.
    await expect(page.locator(HOST).getByLabel('Anzeigename')).not.toHaveAttribute('role', 'combobox');
    await expect(page.locator(HOST).getByLabel('Mahlzeit')).toHaveAttribute('role', 'combobox');
  });
});

test.describe('Eingabefeld — Form Code (0.1.37)', () => {
  // Der Prüfstand stapelt alle Formen untereinander und die App setzt
  // `body { overflow: hidden }` — bei 720 px Höhe läge die Kästen-Reihe als
  // letzte Form unter dem Rand und wäre nicht anklickbar. Höherer Ausschnitt
  // nur für diese Gruppe; an der Seite selbst ändert das nichts (dort sitzt das
  // Feld in einem scrollenden Blatt).
  test.use({ viewport: { width: 1280, height: 1100 } });

  test('Es ist EIN Feld, nicht so viele wie Kästen', async ({ page }) => {
    await mount(page);
    // Sechs Kästen stehen sichtbar da …
    await expect(page.locator(`${HOST} [data-code-cell]`)).toHaveCount(6);
    // … aber die Sprachausgabe sieht genau ein Feld mit einem Namen. Sechs
    // Ein-Zeichen-Kästen wären sechs Felder, jedes mit eigenem Namen, und der
    // Wert stünde nirgends als Ganzes.
    const field = page.locator(HOST).getByLabel('Kurzcode');
    await expect(field).toHaveCount(1);

    await field.fill('');
    await field.pressSequentially('A7K');
    // Der Wert steht am Stück am Feld — nicht auf sechs Kästen verteilt.
    await expect(field).toHaveValue('A7K');
    // Und die Kästen zeigen ihn, sind der Sprachausgabe aber verborgen.
    await expect(page.locator(`${HOST} [data-code-cell]`).first()).toHaveText('A');
    await expect(page.locator(`${HOST} [data-code-cell]`).nth(2)).toHaveText('K');
    await expect(page.locator(`${HOST} [data-code-cell]`).first())
      .toHaveAttribute('aria-hidden', 'true');
  });

  test('Nicht erlaubte Zeichen fallen beim Tippen weg', async ({ page }) => {
    await mount(page);
    const field = page.locator(HOST).getByLabel('Kurzcode');
    await field.click();

    // 0 und 1 sind im Zeichensatz des Kurzcodes nicht drin (sehen wie O und I
    // aus), Satzzeichen sowieso nicht.
    await field.pressSequentially('A0B1-C');
    await expect(field).toHaveValue('ABC');
  });

  test('Einfügen aus der Zwischenablage: derselbe Filter, dieselbe Länge', async ({ page }) => {
    await mount(page);
    const field = page.locator(HOST).getByLabel('Kurzcode');
    await field.click();

    // `insertText` schiebt den ganzen Text in EINEM Rutsch ins Feld — denselben
    // Weg nimmt ein Einfügen aus der Zwischenablage (eine Einfügung vieler
    // Zeichen, kein Tastendruck je Zeichen).
    await page.keyboard.insertText('x9-7 k2!q5');
    // Aussortiert wird VOR dem Deckeln: sonst frässen die Trennzeichen Plätze
    // weg und aus zehn Zeichen blieben vier statt sechs.
    await expect(field).toHaveValue('X97K2Q');
  });

  test('Über die Länge hinaus wird abgeschnitten', async ({ page }) => {
    await mount(page);
    const field = page.locator(HOST).getByLabel('Kurzcode');
    await field.click();
    await field.pressSequentially('ABCDEFGH');
    await expect(field).toHaveValue('ABCDEF');
    await expect(page.locator(`${HOST} [data-code-cell]`)).toHaveCount(6);
  });

  test('Groß-/Kleinschreibung wird mitgeprüft — ohne Umschalt-Taste kommt man ans Ziel', async ({ page }) => {
    await mount(page);
    const field = page.locator(HOST).getByLabel('Kurzcode');
    await field.click();
    await field.pressSequentially('abc');
    await expect(field).toHaveValue('ABC');
    expect(await fired(page)).toContain('code:ABC');
  });

  test('Die Rücktaste löscht über die Kastengrenze hinweg', async ({ page }) => {
    await mount(page);
    const field = page.locator(HOST).getByLabel('Kurzcode');
    await field.click();
    await field.pressSequentially('AB');
    await expect(field).toHaveValue('AB');

    // Die Schreibmarke steht am Ende, die Rücktaste räumt darum das letzte
    // Zeichen weg — auch wenn der Kasten darunter gerade leer ist.
    await page.keyboard.press('Backspace');
    await expect(field).toHaveValue('A');
    await page.keyboard.press('Backspace');
    await expect(field).toHaveValue('');
  });

  test('Bei Fokus steht ein sichtbarer Ring am aktiven Kasten', async ({ page }) => {
    await mount(page);
    const field = page.locator(HOST).getByLabel('Kurzcode');
    const cells = page.locator(`${HOST} [data-code-cell]`);

    // Gemessen wird der ECHTE Ring (Tailwind malt ihn als `box-shadow`), nicht
    // ein Merker im Markup — die echte Schreibmarke ist unsichtbar, ohne den
    // Ring gäbe es gar keinen sichtbaren Fokus (EAA).
    const ringed = async () => {
      const shadows = await cells.evaluateAll((els) =>
        els.map((el) => getComputedStyle(el).boxShadow),
      );
      return shadows.map((s, i) => (s && s !== 'none' ? i : -1)).filter((i) => i >= 0);
    };

    // Ohne Fokus trägt kein Kasten einen Ring.
    expect(await ringed()).toEqual([]);

    await field.click();
    expect(await ringed()).toEqual([0]);

    await field.pressSequentially('AB');
    // Der aktive Kasten ist immer der nächste leere.
    expect(await ringed()).toEqual([2]);

    // Beim vollen Code bleibt der letzte Kasten der aktive.
    await field.pressSequentially('CDEF');
    expect(await ringed()).toEqual([5]);

    // Und beim Verlassen ist der Ring wieder weg.
    await page.locator(HOST).getByLabel('Anzeigename').click();
    expect(await ringed()).toEqual([]);
  });

  test('Das Feld deckt die Kästen ab — ein Tipp landet im Feld, nicht daneben', async ({ page }) => {
    await mount(page);
    const field = page.locator(HOST).getByLabel('Kurzcode');
    // Ein `sr-only`-Feld wäre 1 px gross; dann träfe ein Tipp auf die Kästen
    // und das Feld bekäme nie den Fokus.
    const box = await stableBoundingBox(field);
    const row = await stableBoundingBox(page.locator(`${HOST} [data-code-cell]`).first());
    expect(box.height).toBeGreaterThanOrEqual(row.height);
    expect(box.width).toBeGreaterThan(row.width);

    // Ein Tipp mitten auf den vierten Kasten landet im Feld — der Kasten selbst
    // ist gar nicht anklickbar, das Feld liegt darüber.
    const cell = await stableBoundingBox(page.locator(`${HOST} [data-code-cell]`).nth(3));
    await page.mouse.click(cell.x + cell.width / 2, cell.y + cell.height / 2);
    await expect(field).toBeFocused();
  });
});

test.describe('Eingabefeld — Knöpfe in der Hülle (0.1.37)', () => {
  // Wie bei der Code-Form: der Prüfstand stapelt alle Formen und die App setzt
  // `body { overflow: hidden }` — bei 720 px läge das untere Ende ausserhalb.
  test.use({ viewport: { width: 1280, height: 1100 } });

  test('Der Knopf sitzt IM Feld-Rahmen, nicht daneben', async ({ page }) => {
    await mount(page);
    const shell = page.locator(HOST).getByLabel('Nachricht schreiben').locator('..');
    const shellBox = await stableBoundingBox(shell);

    // Genau das war der Grund für die Variante: vorher baute die Seite einen
    // eigenen Rahmen um ein durchsichtiges Feld, weil der Baustein hier keinen
    // Platz hatte. Beide Seiten werden geprüft — sonst bliebe die eine grün,
    // während die andere aus der Hülle rutscht.
    for (const name of ['Emoji einfügen', 'Verzieren']) {
      const box = await stableBoundingBox(page.locator(HOST).getByRole('button', { name }));
      expect(box.x, `${name} links draussen`).toBeGreaterThanOrEqual(shellBox.x - 1);
      expect(box.x + box.width, `${name} rechts draussen`)
        .toBeLessThanOrEqual(shellBox.x + shellBox.width + 1);
      expect(box.y, `${name} oben draussen`).toBeGreaterThanOrEqual(shellBox.y - 1);
      expect(box.y + box.height, `${name} unten draussen`)
        .toBeLessThanOrEqual(shellBox.y + shellBox.height + 1);
    }
  });

  test('`side` entscheidet die Seite — Anfang und Ende gehen beide', async ({ page }) => {
    await mount(page);
    const field = page.locator(HOST).getByLabel('Nachricht schreiben');
    const emoji = page.locator(HOST).getByRole('button', { name: 'Emoji einfügen' });
    const sparkle = page.locator(HOST).getByRole('button', { name: 'Verzieren' });

    const fieldBox = await stableBoundingBox(field);
    const emojiBox = await stableBoundingBox(emoji);
    const sparkleBox = await stableBoundingBox(sparkle);
    // Der Emoji-Knopf bleibt, wo der Nutzer ihn kennt: am Anfang.
    expect(emojiBox.x).toBeLessThan(fieldBox.x);
    // Ohne `side` sitzt ein Knopf am Ende.
    expect(sparkleBox.x).toBeGreaterThan(fieldBox.x + fieldBox.width - 1);
  });

  test('Jeder Knopf trägt seine Beschriftung und hält 44 × 44 px', async ({ page }) => {
    await mount(page);
    for (const name of ['Emoji einfügen', 'Verzieren']) {
      const b = page.locator(HOST).getByRole('button', { name });
      await expect(b).toHaveCount(1);
      const box = await stableBoundingBox(b);
      expect(box.width, `${name} zu schmal`).toBeGreaterThanOrEqual(44);
      expect(box.height, `${name} zu flach`).toBeGreaterThanOrEqual(44);
      // Das Symbol selbst ist stumm — den Namen trägt die Beschriftung.
      await expect(b.locator('svg')).toHaveAttribute('aria-hidden', 'true');
    }
  });

  test('`pressed` kommt als aria-pressed an und färbt den Knopf um', async ({ page }) => {
    await mount(page);
    const emoji = page.locator(HOST).getByRole('button', { name: 'Emoji einfügen' });
    await expect(emoji).toHaveAttribute('aria-pressed', 'false');

    // Die Farbe IMMER ohne Zeiger darauf messen: `INNER_BUTTON` hellt beim
    // Überfahren ohnehin auf, und nach einem Klick bleibt der Zeiger liegen —
    // sonst misst der Test den Hover und nicht den gedrückten Zustand.
    const farbeOhneZeiger = async () => {
      await page.mouse.move(0, 0);
      return emoji.evaluate((el) => getComputedStyle(el).color);
    };
    const ruhend = await farbeOhneZeiger();

    await emoji.click();
    await expect(emoji).toHaveAttribute('aria-pressed', 'true');
    expect(await fired(page)).toContain('emoji:toggle');

    // Gedrückt ist die Akzent-Rolle — das Aussehen gehört dem Baustein, der
    // Aufrufer reicht keine Farbe durch. Gemessen gegen ein Element, das die
    // Rolle wirklich trägt, statt nur gegen „irgendwas anderes".
    const akzent = await page.evaluate(() => {
      const probe = document.createElement('span');
      probe.className = 'text-accent';
      document.body.appendChild(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    });
    // `expect.poll`, weil der Knopf `transition-colors` trägt: eine Messung
    // direkt nach dem Klick träfe die Farbe mitten im Übergang.
    await page.mouse.move(0, 0);
    await expect
      .poll(() => emoji.evaluate((el) => getComputedStyle(el).color))
      .toBe(akzent);
    expect(await farbeOhneZeiger()).not.toBe(ruhend);
  });

  test('Der Fokus-Ring liegt nach innen — die Hülle schneidet ihn sonst ab', async ({ page }) => {
    await mount(page);
    const emoji = page.locator(HOST).getByRole('button', { name: 'Emoji einfügen' });
    await emoji.focus();
    // `ring-inset` malt Tailwind als box-shadow MIT `inset`; ohne das läge der
    // Ring auf dem Hüllenrand und würde von `overflow-hidden` gekappt.
    const shadow = await emoji.evaluate((el) => getComputedStyle(el).boxShadow);
    expect(shadow).not.toBe('none');
    expect(shadow).toContain('inset');
  });

  test('Ein Knopf bedient das Feld, er ersetzt es nicht', async ({ page }) => {
    await mount(page);
    const field = page.locator(HOST).getByLabel('Nachricht schreiben');
    // Das Feld bleibt ein gewöhnliches mehrzeiliges Feld — die Knöpfe sitzen
    // daneben in derselben Hülle, nicht davor.
    await field.click();
    await field.pressSequentially('Hallo');
    await expect(field).toHaveValue('Hallo');
    expect(await fired(page)).toContain('chat:Hallo');
  });
});
