import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Das kanonische Eingabefeld aus `0 App Modul.md` 0.1.37 — der Baustein, der die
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
    const errorRow = page.locator(`${HOST} [role="alert"]`);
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
});
