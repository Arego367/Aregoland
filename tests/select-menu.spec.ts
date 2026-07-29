import { test, expect, type Page } from '@playwright/test';

/**
 * Auswahl-Feld (`0 App Modul.md` 0.1.32) und Menü (0.1.33) — die zwei
 * kanonischen Bausteine, die das rohe `<select>` und die seiten-eigenen Menüs
 * abgelöst haben.
 *
 * Warum es diesen Test gibt: Beim nativen `<select>` erledigte der Browser
 * Tastatur, Auswahl und Antipp-Größe von selbst. Seit das Feld Eigenbau ist
 * (die System-Liste ignoriert das Erscheinungsbild und sieht auf jedem Gerät
 * anders aus), muss all das der Baustein leisten — und am Code sieht man nicht,
 * ob es im echten DOM auch greift.
 *
 * Geprüft wird am gerenderten Baustein:
 *   - Feld und Menü öffnen sich per Maus und per Tastatur       → WCAG 2.1.1
 *   - Pfeiltasten wandern durch die Möglichkeiten, Enter wählt
 *   - Escape schließt, ohne etwas auszulösen
 *   - gesperrte Möglichkeiten lassen sich nicht wählen
 *   - Feld, Menü-Knopf und jeder Eintrag sind ≥ 44×44 px        → EAA
 *   - das Feld meldet sich als Auswahl mit Auf/Zu-Zustand       → WCAG 4.1.2
 *   - gefährliche Einträge tragen die Gefahr-Rolle, nicht Grau
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

const HOST = '#select-menu-test-host';

/**
 * Auslöser über sein `aria-label` greifen statt über die Rolle: solange das
 * Menü offen ist, blendet es den Rest der Seite für den Screenreader aus
 * (`aria-hidden`) — ein Rollen-Zugriff fände den Knopf dann nicht mehr.
 */
const trigger = (page: Page, label: string) => page.locator(`${HOST} [aria-label="${label}"]`);

/**
 * Zwischen zwei Pfeiltasten einen Tick lassen. Der Fokus wandert über einen
 * React-Zustandswechsel; zwei Tastendrücke im selben Rutsch landen sonst beide
 * auf demselben Eintrag — dann misst der Test die Tagesform des Rechners.
 */
async function arrow(page: Page, key: 'ArrowDown' | 'ArrowUp', times = 1): Promise<void> {
  for (let i = 0; i < times; i++) {
    await page.keyboard.press(key);
    await page.waitForTimeout(120);
  }
}

async function mount(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/select-menu.mount.ts');
    await m.mountSelectMenu();
  });
  await page.locator(HOST).getByRole('button', { name: 'Obst' }).waitFor();
}

/** Was der Nutzer wirklich ausgelöst hat (Aufrufe, nicht Anzeige). */
async function fired(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const m = await import('/tests/select-menu.mount.ts');
    return m.readFired();
  });
}

/** Größe eines Elements, gemessen nach der Einblendung. */
async function boxOf(page: Page, name: string, role: 'button' | 'menuitemradio' | 'menuitem') {
  const box = await page.getByRole(role, { name, exact: true }).first().boundingBox();
  expect(box, `${name} nicht gefunden`).not.toBeNull();
  return box!;
}

test.describe('Auswahl-Feld (0.1.32)', () => {
  test('zeigt die aktuelle Wahl und meldet sich als zusammenklappbare Auswahl', async ({ page }) => {
    await mount(page);
    const field = page.locator(HOST).getByRole('button', { name: 'Obst' });

    await expect(field, 'Feld zeigt die aktuelle Wahl nicht an').toContainText('Apfel');
    // Kein natives <select> mehr — genau das ist der Punkt von 0.1.32.
    expect(await page.locator(HOST).locator('select').count(), 'noch ein natives <select> im Baustein').toBe(0);
    await expect(field).toHaveAttribute('aria-expanded', 'false');

    await field.click();
    await expect(trigger(page, 'Obst'), 'Auf/Zu-Zustand wird nicht gemeldet')
      .toHaveAttribute('aria-expanded', 'true');
  });

  test('Maus: eine Möglichkeit anklicken wählt sie aus', async ({ page }) => {
    await mount(page);
    await page.locator(HOST).getByRole('button', { name: 'Obst' }).click();
    await page.getByRole('menuitemradio', { name: 'Birne' }).click();

    expect(await fired(page)).toEqual(['select:birne']);
    await expect(page.locator(HOST).getByRole('button', { name: 'Obst' })).toContainText('Birne');
  });

  test('Tastatur: öffnen, mit den Pfeilen wandern, mit Enter wählen', async ({ page }) => {
    await mount(page);
    const field = page.locator(HOST).getByRole('button', { name: 'Obst' });

    await field.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitemradio', { name: 'Apfel' })).toBeVisible();

    // Offen steht die aktuelle Wahl (Apfel) unter dem Finger. Kirsche ist
    // gesperrt und wird beim Wandern übersprungen: Apfel → Birne → Dattel.
    await arrow(page, 'ArrowDown', 2);
    await page.keyboard.press('Enter');

    expect(await fired(page), 'Pfeil+Enter hat die gesperrte Möglichkeit nicht übersprungen')
      .toEqual(['select:dattel']);
    await expect(field).toContainText('Dattel');
  });

  test('Escape schließt, ohne etwas auszuwählen', async ({ page }) => {
    await mount(page);
    const field = page.locator(HOST).getByRole('button', { name: 'Obst' });

    await field.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitemradio', { name: 'Birne' })).toBeVisible();
    await page.keyboard.press('Escape');

    await expect(field, 'Feld blieb nach Escape offen').toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('menuitemradio', { name: 'Birne' })).toBeHidden();
    expect(await fired(page), 'Escape hat etwas ausgelöst').toEqual([]);
    await expect(field).toContainText('Apfel');
  });

  test('eine gesperrte Möglichkeit lässt sich nicht wählen', async ({ page }) => {
    await mount(page);
    await page.locator(HOST).getByRole('button', { name: 'Obst' }).click();

    const locked = page.getByRole('menuitemradio', { name: 'Kirsche' });
    await expect(locked).toHaveAttribute('aria-disabled', 'true');
    await locked.click({ force: true });

    expect(await fired(page), 'gesperrte Möglichkeit war wählbar').toEqual([]);
  });

  test('Feld und jede Möglichkeit sind mindestens 44×44 px groß', async ({ page }) => {
    await mount(page);
    const field = await boxOf(page, 'Obst', 'button');
    expect(field.height, 'Auswahl-Feld unter 44 px hoch').toBeGreaterThanOrEqual(44);

    await page.locator(HOST).getByRole('button', { name: 'Obst' }).click();
    // Die Liste blendet mit einer Zoom-Geste ein — erst messen, wenn sie steht,
    // sonst liest die Messung die verkleinerte Zwischenstufe.
    await page.waitForTimeout(400);
    for (const name of ['Apfel', 'Birne', 'Kirsche', 'Dattel']) {
      const box = await boxOf(page, name, 'menuitemradio');
      expect(box.height, `Möglichkeit „${name}" unter 44 px hoch`).toBeGreaterThanOrEqual(44);
    }
  });
});

test.describe('Menü (0.1.33)', () => {
  test('Drei-Punkte-Knopf öffnet das Menü und löst den Eintrag aus', async ({ page }) => {
    await mount(page);
    await page.locator(HOST).getByRole('button', { name: 'Menü für Zeile 1' }).click();
    await page.getByRole('menuitem', { name: 'Umbenennen' }).click();

    expect(await fired(page)).toEqual(['menu:edit']);
  });

  test('Tastatur: öffnen, wandern, auslösen', async ({ page }) => {
    await mount(page);
    const dots = page.locator(HOST).getByRole('button', { name: 'Menü für Zeile 1' });

    await dots.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitem', { name: 'Umbenennen' })).toBeVisible();
    // Offen liegt der Finger auf dem ersten Eintrag; ein Pfeil weiter ist der zweite.
    await arrow(page, 'ArrowDown', 1);
    await page.keyboard.press('Enter');

    expect(await fired(page), 'Pfeil+Enter erreichte den zweiten Eintrag nicht').toEqual(['menu:delete']);
  });

  test('Knopf und jeder Eintrag sind mindestens 44×44 px groß', async ({ page }) => {
    await mount(page);
    const dots = await boxOf(page, 'Menü für Zeile 1', 'button');
    expect(dots.width, 'Drei-Punkte-Knopf unter 44 px breit').toBeGreaterThanOrEqual(44);
    expect(dots.height, 'Drei-Punkte-Knopf unter 44 px hoch').toBeGreaterThanOrEqual(44);

    await page.locator(HOST).getByRole('button', { name: 'Menü für Zeile 1' }).click();
    await page.waitForTimeout(400);
    for (const name of ['Umbenennen', 'Löschen']) {
      const box = await boxOf(page, name, 'menuitem');
      expect(box.height, `Eintrag „${name}" unter 44 px hoch`).toBeGreaterThanOrEqual(44);
    }
  });

  test('der gefährliche Eintrag trägt die Gefahr-Rolle, nicht das Normal-Grau', async ({ page }) => {
    await mount(page);
    await page.locator(HOST).getByRole('button', { name: 'Menü für Zeile 1' }).click();

    const colors = await page.evaluate(() => {
      const read = (name: string) => {
        const el = Array.from(document.querySelectorAll('[role="menuitem"]')).find(
          (n) => n.textContent?.trim() === name,
        );
        return el ? getComputedStyle(el).color : null;
      };
      return { normal: read('Umbenennen'), danger: read('Löschen') };
    });

    expect(colors.normal, 'Normal-Eintrag nicht gefunden').not.toBeNull();
    expect(colors.danger, 'Gefahr-Eintrag nicht gefunden').not.toBeNull();
    expect(colors.danger, 'Löschen sieht aus wie ein normaler Eintrag').not.toBe(colors.normal);
  });
});
