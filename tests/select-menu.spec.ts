import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Die kanonischen Auswahl-/Menü-Bausteine aus `0 App Module.md`: Auswahl-Feld
 * (0.1.32), Menü (0.1.33), Mehrfachauswahl (0.1.38) und der Aufklapp-Bereich
 * in der Variante `inline` (0.1.36). Sie haben das rohe `<select>`, die
 * rohen Häkchen-Kästchen, die seiten-eigenen Menüs und die seiten-eigene
 * Klapp-Mechanik abgelöst.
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
 *   - Mehrfachauswahl: mehrere gleichzeitig aktiv, letzte Wahl bleibt stehen
 *   - der Aufklapper meldet Auf/Zu und zeigt zugeklappt seinen Stand als Text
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
  // Erst messen, wenn die App gerendert hat: ihre Stile kommen mit dem App-Modul,
  // und das laedt erst nach dem Geraete-Tresor (Card 0.88). Direkt nach `goto`
  // gemessen, lag das Ergebnis vor den Stilen — mit 30-40 ms mehr Startzeit rot.
  await page.waitForFunction(() => (document.getElementById('root')?.childElementCount ?? 0) > 0, null, { timeout: 60_000 });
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
  const target = page.getByRole(role, { name, exact: true }).first();
  await expect(target, `${name} nicht gefunden`).toBeVisible();
  // Ueber stableBoundingBox statt direkt boundingBox(): sonst faellt die Messung
  // mitten in die Aufklapp-Animation und liefert eine Zwischengroesse (21 statt
  // 44 px) — ein Fehler, den es im fertigen Bild nie gibt.
  return stableBoundingBox(target);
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

test.describe('Mehrfachauswahl (0.1.38)', () => {
  // Im Pruefstand stehen ZWEI Mehrfachauswahlen mit Wochentags-Namen: diese
  // dreitaegige und die siebentaegige des Form-Rueckfalls weiter unten. Jeder
  // Test greift darum ueber SEINEN Rahmen, nicht ueber den blossen Namen.
  const TAGE = '#ms-tage-rahmen';

  test('mehrere gleichzeitig aktiv — anders als beim Auswahl-Feld', async ({ page }) => {
    await mount(page);
    const mo = page.locator(TAGE).getByRole('button', { name: 'Montag', exact: true });
    const di = page.locator(TAGE).getByRole('button', { name: 'Dienstag', exact: true });

    await expect(mo, 'Vorauswahl fehlt').toHaveAttribute('aria-pressed', 'true');
    await expect(di).toHaveAttribute('aria-pressed', 'false');

    await di.click();
    // Beide stehen jetzt — das ist der Unterschied zum Auswahl-Feld.
    await expect(mo).toHaveAttribute('aria-pressed', 'true');
    await expect(di).toHaveAttribute('aria-pressed', 'true');
    expect(await fired(page)).toEqual(['days:mo+di']);
  });

  test('die letzte Wahl lässt sich nicht abwählen', async ({ page }) => {
    await mount(page);
    // „Montag" ist der einzige gesetzte Eintrag; ein Klick darauf darf die
    // Gruppe nicht leer zurücklassen (`requireOne`).
    await page.locator(TAGE).getByRole('button', { name: 'Montag', exact: true }).click({ force: true });

    expect(await fired(page), 'letzte Wahl war abwählbar').toEqual([]);
    await expect(page.locator(TAGE).getByRole('button', { name: 'Montag', exact: true }))
      .toHaveAttribute('aria-pressed', 'true');
  });

  test('der Stand steht als Text da, nicht nur farbig', async ({ page }) => {
    await mount(page);
    // Farbe allein trägt nie die Bedeutung (0.3) — wer Farben nicht
    // unterscheidet, muss den Stand lesen können.
    await expect(page.locator(HOST)).toContainText('1 von 3 Tagen gewählt');
    await page.locator(TAGE).getByRole('button', { name: 'Dienstag', exact: true }).click();
    await expect(page.locator(HOST)).toContainText('2 von 3 Tagen gewählt');
  });

  test('jede Pille ist mindestens 44×44 px groß', async ({ page }) => {
    await mount(page);
    for (const name of ['Montag', 'Dienstag', 'Mittwoch']) {
      const box = await stableBoundingBox(
        page.locator(TAGE).getByRole('button', { name, exact: true }),
      );
      expect(box.height, `Pille „${name}" unter 44 px hoch`).toBeGreaterThanOrEqual(44);
      expect(box.width, `Pille „${name}" unter 44 px breit`).toBeGreaterThanOrEqual(44);
    }
  });

  test('die Liste hakt ganze Zeilen an, nicht nur das Kästchen', async ({ page }) => {
    await mount(page);
    const ben = page.getByRole('checkbox', { name: 'Ben' });
    await expect(ben).toHaveAttribute('aria-checked', 'false');

    // Ganz am Zeilen-Anfang klicken — dort sitzt kein Häkchen, nur Text.
    const box = await stableBoundingBox(page.getByRole('checkbox', { name: 'Ben' }));
    await page.mouse.click(box.x + 8, box.y + box.height / 2);

    await expect(ben).toHaveAttribute('aria-checked', 'true');
    expect(await fired(page)).toEqual(['members:anna+ben']);
  });

  test('der Sammel-Schalter setzt alle und räumt alle weg', async ({ page }) => {
    await mount(page);
    const master = page.getByRole('switch', { name: 'Alle auswählen' });

    // Teilweise gewählt: der Schalter steht auf „aus", der genaue Stand liest
    // sich als Text daneben (0.1.4 — die mittige Knopf-Position allein sagt
    // nichts).
    await expect(master).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator(HOST)).toContainText('1 von 3 Mitgliedern gewählt');

    await master.click();
    await expect(master).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator(HOST)).toContainText('3 von 3 Mitgliedern gewählt');
    for (const name of ['Anna', 'Ben', 'Cem']) {
      await expect(page.getByRole('checkbox', { name })).toHaveAttribute('aria-checked', 'true');
    }

    await master.click();
    await expect(master).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator(HOST)).toContainText('0 von 3 Mitgliedern gewählt');
    expect(await fired(page)).toEqual(['members:anna+ben+cem', 'members:']);
  });

  test('der Sammel-Schalter ist mindestens 44×44 px groß', async ({ page }) => {
    await mount(page);
    const box = await stableBoundingBox(page.getByRole('switch', { name: 'Alle auswählen' }));
    expect(box.height, 'Sammel-Schalter unter 44 px hoch').toBeGreaterThanOrEqual(44);
    expect(box.width, 'Sammel-Schalter unter 44 px breit').toBeGreaterThanOrEqual(44);
  });
});

test.describe('Aufklapp-Bereich, Variante inline (0.1.36)', () => {
  test('meldet Auf/Zu und verbindet Kopf mit Inhalt', async ({ page }) => {
    await mount(page);
    const head = page.getByRole('button', { name: /Ansicht einstellen/ });

    await expect(head).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator(HOST).getByText('Inhalt des Aufklappers')).toBeHidden();

    // Die Verbindung Kopf → Inhalt ist Sache des Bausteins (0.1.36): eine
    // Sprachausgabe muss am Kopf erfahren, WAS sich da auf- und zuklappt.
    const controls = await head.getAttribute('aria-controls');
    expect(controls, 'Kopf nennt seinen Inhalt nicht').toBeTruthy();

    await head.click();
    await expect(head).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator(HOST).getByText('Inhalt des Aufklappers')).toBeVisible();

    // Zeigt `aria-controls` auch wirklich auf den aufgeklappten Inhalt? Im
    // Browser nachschlagen — die Id kommt aus React (`useId`) und trägt
    // Doppelpunkte, die kein CSS-Selektor roh verträgt.
    const points = await page.evaluate(
      (id) => document.getElementById(id)?.textContent?.trim() ?? null,
      controls!,
    );
    expect(points, '`aria-controls` zeigt nicht auf den Inhalt').toBe('Inhalt des Aufklappers');
  });

  test('zugeklappt steht der Stand in der Titelzeile', async ({ page }) => {
    await mount(page);
    // Ohne diesen Text müsste man erst aufklappen, um zu sehen, ob überhaupt
    // etwas eingestellt ist.
    await expect(page.getByRole('button', { name: /Ansicht einstellen/ })).toContainText('3 Tage');
  });

  test('der Aufklapp-Kopf ist mindestens 44 px hoch', async ({ page }) => {
    await mount(page);
    // Wie die uebrigen Tap-Ziel-Pruefungen ueber `stableBoundingBox` (siehe
    // `boxOf` oben): direkt gemessen fiel die Zahl unter Last mitten in die
    // Einblend-Animation und meldete eine Zwischengroesse — ein Fehler, den es
    // im fertigen Bild nie gibt. Die eine Stelle hier war als einzige noch roh.
    const kopf = page.getByRole('button', { name: /Ansicht einstellen/ });
    await expect(kopf, 'Aufklapp-Kopf nicht gefunden').toBeVisible();
    const box = await stableBoundingBox(kopf);
    expect(box.height, 'Aufklapp-Kopf unter 44 px hoch').toBeGreaterThanOrEqual(44);
  });
});

/**
 * Das Halte-Menü (0.1.33) — dasselbe Menü, anderer Auslöser.
 *
 * Warum es diese Gruppe gibt: Das Menü hängt am ELEMENT und an dessen
 * Unterkante, nicht am Druckpunkt. Ein Druckpunkt ist ein Anker ohne Breite;
 * eine 220 px breite Fläche daran findet auf einer Zeile über die volle
 * Handy-Breite weder rechts noch links Platz und ragt aus dem Fenster. Auf
 * 390 px traf das jeden Druck zwischen etwa x=169 und x=221 — genau die Mitte
 * einer solchen Zeile. An einer Unterkante ist die waagerechte Richtung frei
 * und die Fläche wird zurück ins Fenster geschoben.
 *
 * Und der Auslöser ist ein eigener: ein Aufklapp-Menü geht sonst schon auf
 * einen KURZEN Druck auf. Dass hier NUR das lange Drücken zählt, ist der
 * wichtigste Test der Gruppe — sonst öffnet jeder Tipp auf eine Aufgaben-Zeile
 * das Menü statt der Aufgabe.
 */
test.describe('Halte-Menü (0.1.33)', () => {
  const ROW = `${HOST} [aria-label="Zeile 2 oeffnen"]`;

  /** Drücken und liegen lassen — als Finger, denn nur der löst das Halten aus. */
  async function halten(page: Page, ms = 900): Promise<void> {
    const ziel = page.locator(ROW);
    const box = await ziel.boundingBox();
    expect(box, 'Zeile nicht gefunden').not.toBeNull();
    const finger = {
      pointerId: 1,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      clientX: Math.round(box!.x + box!.width / 2),
      clientY: Math.round(box!.y + box!.height / 2),
    };
    await ziel.dispatchEvent('pointerdown', { ...finger, buttons: 1 });
    await page.waitForTimeout(ms);
    await ziel.dispatchEvent('pointerup', { ...finger, buttons: 0 });
    await page.waitForTimeout(300);
  }

  test('langes Drücken öffnet es und der Eintrag löst aus', async ({ page }) => {
    await mount(page);
    await halten(page);

    await page.getByRole('menuitem', { name: 'Antworten' }).click();
    expect(await fired(page)).toEqual(['hold:reply']);
  });

  test('ein Tipp öffnet es NICHT — er bedient die Zeile', async ({ page }) => {
    await mount(page);
    // Kurz drücken und gleich loslassen: das ist die normale Bedienung. Ginge
    // hier das Menü auf, waere jede Zeile der App unbenutzbar geworden.
    await halten(page, 120);

    expect(
      await page.getByRole('menuitem').count(),
      'ein kurzer Tipp hat das Halte-Menü geöffnet',
    ).toBe(0);
    // Und der Knopf IN der Zeile tut weiter, was er soll.
    await page.locator(ROW).click();
    expect(await fired(page)).toEqual(['row:open']);
  });

  test('Rechtsklick öffnet es — der Weg mit der Maus', async ({ page }) => {
    await mount(page);
    await page.locator(ROW).click({ button: 'right' });

    await expect(page.getByRole('menuitem', { name: 'Antworten' })).toBeVisible();
  });

  test('eine gehaltene Maustaste öffnet es nicht', async ({ page }) => {
    await mount(page);
    const box = await page.locator(ROW).boundingBox();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(900);
    await page.mouse.up();

    // Mit der Maus ist der Rechtsklick der Weg; ein gehaltener Linksklick ist
    // beim Markieren von Text ganz normal und darf nichts aufklappen.
    expect(await page.getByRole('menuitem').count(), 'gehaltene Maustaste hat aufgeklappt').toBe(0);
  });

  test('auf Handy-Breite bleibt es im Fenster', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mount(page);
    await halten(page);

    const flaeche = page.getByRole('menu');
    await expect(flaeche).toBeVisible();
    const box = await stableBoundingBox(flaeche);
    // Der alte Bau lag hier bei x=-15 und schnitt die Einträge links ab.
    expect(box.x, 'Menü ragt über den linken Fensterrand').toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, 'Menü ragt über den rechten Fensterrand').toBeLessThanOrEqual(390);
  });
});

/**
 * Die System-Streifen des Geräts (Support #103).
 *
 * Warum es diese Gruppe gibt: Auf Android zeichnet die Hülle randlos — die
 * Layout-Fläche reicht unter die Statusleiste oben und die
 * System-Navigationsleiste unten. `documentElement.clientHeight` zählt beide
 * mit. Der Baustein hielt diese Streifen darum für freien Platz und legte die
 * aufgeklappte Liste bis hinein: Aras' Prioritäts-Feld (1–10) endete hinter der
 * Navigationsleiste, die „10" war nicht zu treffen. Auf dem Entwickler-Rechner
 * und im Prüfstand sind die Streifen 0 — ohne diesen Test fällt es hier nie auf.
 *
 * Gemessen wird an dem Fühler, an dem auch der Baustein misst: einem
 * 0×0-Kästchen mit `padding: env(safe-area-inset-*)`. Der Test stellt seine
 * Polsterung um und tut damit genau das, was das Gerät tut.
 */
test.describe('System-Streifen (0.1.32/0.1.33)', () => {
  /** So hoch ist die Navigationsleiste auf Aras' Gerät, in CSS-Pixeln. */
  const UNTEN = 48;
  const HOEHE = 844;

  /**
   * Die Streifen anlegen. Der Fühler entsteht erst beim ersten Messen — darum
   * einmal auf- und wieder zuklappen, bevor er sich umstellen lässt.
   */
  async function systemStreifen(page: Page): Promise<void> {
    await trigger(page, 'Priorität').click();
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);

    const gesetzt = await page.evaluate((unten) => {
      const probe = document.querySelector<HTMLElement>('[data-app-safe-area]');
      if (!probe) return false;
      probe.style.paddingBottom = `${unten}px`;
      return true;
    }, UNTEN);
    expect(gesetzt, 'Fühler für die System-Streifen nicht gefunden').toBe(true);
  }

  test('die aufgeklappte Liste bleibt über der Navigationsleiste', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: HOEHE });
    await mount(page);
    await systemStreifen(page);

    await trigger(page, 'Priorität').click();
    const flaeche = page.getByRole('menu');
    await expect(flaeche).toBeVisible();
    const box = await stableBoundingBox(flaeche);

    // Vor der Reparatur endete die Liste bei y=832 — also 32 px hinter der
    // Navigationsleiste, und der letzte Eintrag war nur zur Hälfte da.
    expect(box.y, 'Liste ragt unter die Statusleiste').toBeGreaterThanOrEqual(0);
    expect(
      Math.round(box.y + box.height),
      'Liste ragt hinter die System-Navigationsleiste',
    ).toBeLessThanOrEqual(HOEHE - UNTEN);
  });

  test('der letzte Eintrag ist erreichbar und wählbar', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: HOEHE });
    await mount(page);
    await systemStreifen(page);

    await trigger(page, 'Priorität').click();
    // Genau der Griff, der Aras nicht gelang: bis ans Ende der Liste und die
    // „10" antippen. Die Liste ist höher als ihr Platz, rollt also — der
    // Baustein deckelt die Höhe (`max-h`), statt über den Rand zu wachsen.
    const zehn = page.getByRole('menuitemradio', { name: '10 · am wichtigsten' });
    await zehn.scrollIntoViewIfNeeded();
    const box = await stableBoundingBox(zehn);
    expect(
      Math.round(box.y + box.height),
      'letzter Eintrag liegt hinter der Navigationsleiste',
    ).toBeLessThanOrEqual(HOEHE - UNTEN);

    await zehn.click();
    expect(await fired(page)).toEqual(['prio:10']);
  });
});

/**
 * Der Form-Rückfall der Mehrfachauswahl (0.1.38): passt die Pillen-Reihe nicht
 * mehr, rendert der Baustein die Liste mit Häkchen — von selbst, ohne dass der
 * Aufrufer misst.
 *
 * Warum das hier steht und nicht nur in einer Messung: sichtbar wird die
 * Umschaltung ausschliesslich auf schmalen Geräten. Fällt sie beim nächsten
 * Umbau am Baustein weg, merkt es hier niemand — die Pillen hingen dann wieder
 * über den Rand, so wie vor Aufgabe 978.
 *
 * Gebraucht werden `n × 44 + (n−1) × 4` px (Rechnung in 0.1.15). Bei sieben
 * Wochentagen sind das 332 px; der Rahmen im Prüfstand lässt sich zur Laufzeit
 * umstellen, damit beide Seiten der Grenze in EINEM Test vorkommen.
 */
test.describe('Mehrfachauswahl — Form-Rückfall (0.1.38)', () => {
  const RAHMEN = '#ms-wochentage-rahmen';
  const GRUPPE = `${RAHMEN} [role="group"]`;

  /** Rahmen-Breite umstellen und der Messung des Bausteins Zeit geben. */
  async function breite(page: Page, px: number) {
    await page.evaluate((w) => {
      const el = document.getElementById('ms-wochentage-rahmen');
      if (el) el.style.width = `${w}px`;
    }, px);
    await page.waitForTimeout(150);
  }

  /** Welche Form steht gerade da — und hält jeder Eintrag sein Tap-Ziel? */
  async function form(page: Page) {
    return page.evaluate((sel) => {
      const g = document.querySelector<HTMLElement>(sel);
      if (!g) return null;
      const kids = [...g.children].map((c) => {
        const b = c.getBoundingClientRect();
        return { w: b.width, h: b.height, top: Math.round(b.top), right: b.right, rolle: c.getAttribute('role') ?? '' };
      });
      const gb = g.getBoundingClientRect();
      return {
        form: kids[0]?.rolle === 'checkbox' ? 'liste' : 'pillen',
        anzahl: kids.length,
        zeilen: new Set(kids.map((k) => k.top)).size,
        zuKlein: kids.filter((k) => k.w < 43.5 || k.h < 43.5).length,
        ueberRand: kids.some((k) => k.right > gb.right + 1),
      };
    }, GRUPPE);
  }

  test('breit genug: Pillen in EINER Zeile, keine unter 44 px', async ({ page }) => {
    await mount(page);
    await breite(page, 400);
    const r = await form(page);
    expect(r, 'Wochentage-Gruppe nicht gefunden').not.toBeNull();
    expect(r!.form, 'bei 400 px gehören dort Pillen hin').toBe('pillen');
    expect(r!.anzahl).toBe(7);
    expect(r!.zeilen, 'die Pillen-Reihe bricht nicht um').toBe(1);
    expect(r!.zuKlein, 'jede Pille hält 44 × 44 px').toBe(0);
    expect(r!.ueberRand, 'nichts hängt über den Rand').toBe(false);
  });

  test('zu schmal: der Baustein fällt selbst auf die Liste', async ({ page }) => {
    await mount(page);
    await breite(page, 300);
    const r = await form(page);
    expect(r!.form, 'bei 300 px passen sieben Pillen nicht — dann die Liste').toBe('liste');
    expect(r!.anzahl).toBe(7);
    expect(r!.zeilen, 'die Liste stellt jeden Eintrag in eine eigene Zeile').toBe(7);
    expect(r!.zuKlein, 'auch jede Listen-Zeile hält 44 px').toBe(0);
    expect(r!.ueberRand, 'nichts hängt über den Rand').toBe(false);
  });

  test('die Grenze liegt auf dem gerechneten Pixel', async ({ page }) => {
    await mount(page);
    // 7 × 44 + 6 × 4 = 332. Genau darauf noch Pillen …
    await breite(page, 332);
    expect((await form(page))!.form, 'auf 332 px passen die Pillen gerade noch').toBe('pillen');
    // … einen Pixel darunter nicht mehr.
    await breite(page, 331);
    expect((await form(page))!.form, 'auf 331 px nicht mehr').toBe('liste');
  });

  test('der Rückfall ist keine Einbahnstrasse — wird es wieder breit, kommen die Pillen zurück', async ({ page }) => {
    await mount(page);
    await breite(page, 300);
    expect((await form(page))!.form).toBe('liste');
    await breite(page, 420);
    const r = await form(page);
    expect(r!.form, 'zurück auf Pillen').toBe('pillen');
    expect(r!.zeilen).toBe(1);
    expect(r!.zuKlein).toBe(0);
  });

  test('in beiden Formen bleibt die Auswahl dieselbe', async ({ page }) => {
    await mount(page);
    // Vorbelegt sind Mo und Di — die Umschaltung darf daran nichts ändern.
    await breite(page, 400);
    await expect(page.locator(`${GRUPPE} [aria-pressed="true"]`)).toHaveCount(2);
    await breite(page, 300);
    await expect(page.locator(`${GRUPPE} [aria-checked="true"]`)).toHaveCount(2);
  });
});
