import { test, expect, type Page } from '@playwright/test';

/**
 * Kundenkarten und Tickets im Tresor (597ay, `Tickets-Karten-597.html`,
 * Baustein 0.1.103) an der echt gerenderten Oberfläche.
 *
 * Geprüft wird:
 *   - Liste: Filter „Karten · n" / „Tickets · n", Abschnitte, das Tagesschild
 *     („Heute" am Tag selbst), Vergangenes eingeklappt, nichts gelöscht
 *   - Vorzeige-Ansicht: weiß auch im dunklen Theme, Strichcode mit ganzen
 *     Pixeln (≥ 2 je Modul), Nummer in Vierergruppen; kein „Löschen" dort;
 *     im Browser kein Satz über die Helligkeit
 *   - Ticket mit zwei Plätzen: ‹ › blättern, der Platz wechselt mit
 *   - Bearbeiten hinter dem Stift, Löschen im Formular mit zweistufiger Frage;
 *     ein Ticket behält beim Bearbeiten seine Codes und den Einlass
 *   - Neue Karte: Pflichtfelder am Feld, ein Umlaut passt in keinen
 *     Strichcode, als QR-Code geht es
 */

const MODUL = '/tests/passwords-screen.mount.ts';

async function mount(page: Page, opts: { dark?: boolean } = {}): Promise<void> {
  await page.goto('/');
  await page.evaluate(async ([m, o]) => {
    const mod = await import(m);
    await mod.mountPasswords(o);
  }, [MODUL, { cards: true, ...opts }] as const);
}

const host = (page: Page) => page.locator('#passwords-host');
const cardNames = (page: Page) => page.evaluate(async (m) => (await import(m)).cardNames(), MODUL);

test.describe('Tresor: Karten und Tickets', () => {
  test('Liste: Filter, Abschnitte, Heute, Vergangen', async ({ page }) => {
    await mount(page);
    await expect(host(page).getByRole('radio', { name: 'Alle · 6' })).toBeChecked();
    await expect(host(page).getByRole('radio', { name: 'Karten · 2' })).toBeVisible();
    await expect(host(page).getByRole('radio', { name: 'Tickets · 2' })).toBeVisible();
    const tickets = host(page).getByRole('list', { name: 'Tickets · nach Datum' });
    await expect(tickets.getByRole('listitem')).toHaveCount(2);
    await expect(tickets.getByRole('listitem').first()).toContainText('Kino: Dune');
    await expect(tickets.getByRole('listitem').first()).toContainText('Heute');
    await expect(tickets.getByRole('listitem').nth(1)).toContainText('Coldplay');
    await expect(tickets.getByRole('listitem').nth(1)).not.toContainText('Heute');
    await expect(host(page).getByRole('list', { name: 'Kundenkarten' }).getByRole('listitem')).toHaveCount(2);
    // Vergangen: eingeklappt, mit Zahl; aufgeklappt steht es da und bleibt.
    await expect(host(page).getByText('1 Ticket')).toBeVisible();
    await expect(host(page).getByText('Hertha BSC')).toHaveCount(0);
    await host(page).getByRole('button', { name: /Vergangen/ }).click();
    await expect(host(page).getByText('Hertha BSC')).toBeVisible();
    await expect(host(page).getByText('Nichts wird von selbst gelöscht.')).toBeVisible();
    // Filter „Karten": nur die Karten, keine Passwörter.
    await host(page).getByRole('radio', { name: 'Karten · 2' }).click();
    await expect(host(page).getByText('GitHub')).toHaveCount(0);
    await expect(host(page).getByRole('list', { name: 'Tickets · nach Datum' })).toHaveCount(0);
    await expect(host(page).getByRole('list', { name: 'Kundenkarten' }).getByRole('listitem')).toHaveCount(2);
    // Suche über den Ort.
    await host(page).getByRole('radio', { name: 'Alle · 6' }).click();
    await host(page).getByRole('searchbox').fill('olympia');
    await expect(host(page).getByRole('list', { name: 'Tickets · nach Datum' }).getByRole('listitem')).toHaveCount(1);
  });

  test('Karte zeigen: weiß im dunklen Theme, Strichcode, Nummer', async ({ page }) => {
    await mount(page, { dark: true });
    await host(page).getByRole('button', { name: /^Payback/ }).click();
    const view = page.getByRole('dialog', { name: 'Payback' });
    await expect(view).toBeVisible();
    const bg = await view.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(bg).toBe('rgb(255, 255, 255)');
    const tile = view.getByRole('img', { name: 'Strichcode von Payback' });
    await expect(tile).toBeVisible();
    expect(Number(await tile.getAttribute('data-module-px'))).toBeGreaterThanOrEqual(2);
    await expect(view.getByText('3083')).toBeVisible();
    await expect(view.getByText('7745')).toBeVisible();
    await expect(view.getByText('Liest die Kasse nichts? Lies die Nummer vor.')).toBeVisible();
    await expect(view.getByText('Der Bildschirm ist jetzt ganz hell.')).toHaveCount(0);
    await expect(view.getByRole('button', { name: 'Löschen' })).toHaveCount(0);
  });

  test('Ticket mit zwei Plätzen: blättern', async ({ page }) => {
    await mount(page);
    await host(page).getByRole('button', { name: /^Coldplay/ }).click();
    const view = page.getByRole('dialog', { name: 'Coldplay' });
    await expect(view.getByRole('img', { name: 'QR-Code von Coldplay' })).toBeVisible();
    await expect(view.getByText('Ticket 1 von 2')).toBeVisible();
    await expect(view.getByText('Block C · Reihe 12 · Platz 7')).toBeVisible();
    await expect(view.getByText(/Einlass 18:00/)).toBeVisible();
    await expect(view.getByRole('button', { name: 'Voriges Ticket' })).toBeDisabled();
    await view.getByRole('button', { name: 'Nächstes Ticket' }).click();
    await expect(view.getByText('Ticket 2 von 2')).toBeVisible();
    await expect(view.getByText('Block C · Reihe 12 · Platz 8')).toBeVisible();
    await expect(view.getByRole('button', { name: 'Nächstes Ticket' })).toBeDisabled();
  });

  test('Bearbeiten hinter dem Stift, Löschen fragt zweimal', async ({ page }) => {
    await mount(page);
    await host(page).getByRole('button', { name: /^Payback/ }).click();
    await page.getByRole('dialog', { name: 'Payback' }).getByRole('button', { name: 'Bearbeiten' }).click();
    const form = page.getByRole('dialog', { name: 'Kundenkarte' });
    await form.getByLabel('Name').fill('Payback Karte');
    await form.getByRole('button', { name: 'Speichern' }).click();
    await expect(page.getByText('„Payback Karte“ ist gespeichert').locator('visible=true').first()).toBeVisible();
    await expect.poll(() => cardNames(page)).toContain('Payback Karte');

    await page.getByRole('dialog', { name: 'Payback Karte' }).getByRole('button', { name: 'Bearbeiten' }).click();
    await page.getByRole('dialog', { name: 'Kundenkarte' }).getByRole('button', { name: 'Löschen' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Löschen' }).click();
    expect(await cardNames(page)).toContain('Payback Karte');
    await page.getByRole('alertdialog').getByRole('button', { name: /löschen/i }).last().click();
    await expect.poll(() => cardNames(page)).not.toContain('Payback Karte');
    await expect(host(page).getByRole('radio', { name: 'Karten · 1' })).toBeVisible();
  });

  test('Ticket bearbeiten: zwei Plätze, Einlass bleibt', async ({ page }) => {
    await mount(page);
    await host(page).getByRole('button', { name: /^Coldplay/ }).click();
    await page.getByRole('dialog', { name: 'Coldplay' }).getByRole('button', { name: 'Bearbeiten' }).click();
    const form = page.getByRole('dialog', { name: 'Ticket' });
    await expect(form.getByText('QR-Code erkannt.')).toHaveCount(0);
    await expect(form.getByLabel('Platz · Ticket 2 (freiwillig)')).toHaveValue('Block C · Reihe 12 · Platz 8');
    await form.getByLabel('Was').fill('Coldplay – Music of the Spheres');
    await form.getByLabel('Platz · Ticket 2 (freiwillig)').fill('Block C · Reihe 12 · Platz 9');
    await form.getByRole('button', { name: 'Speichern' }).click();
    const view = page.getByRole('dialog', { name: 'Coldplay – Music of the Spheres' });
    await expect(view.getByText(/Einlass 18:00/)).toBeVisible();
    await view.getByRole('button', { name: 'Nächstes Ticket' }).click();
    await expect(view.getByText('Block C · Reihe 12 · Platz 9')).toBeVisible();
  });

  test('Neue Karte: Pflichtfelder, Umlaut nur als QR-Code', async ({ page }) => {
    await mount(page);
    await host(page).getByRole('button', { name: 'Hinzufügen' }).click();
    await page.getByRole('button', { name: /Nummer eintippen/ }).click();
    const form = page.getByRole('dialog', { name: 'Kundenkarte' });
    await form.getByRole('button', { name: 'Speichern' }).click();
    await expect(form.getByText('Gib der Karte einen Namen.')).toBeVisible();
    await expect(form.getByText('Die Nummer fehlt.')).toBeVisible();
    await form.getByLabel('Name').fill('Bücherei Süd');
    await form.getByLabel('Nummer').fill('Süd-0042');
    await form.getByRole('button', { name: 'Speichern' }).click();
    await expect(form.getByText('Diese Nummer passt in keinen Strichcode. Wähl „QR-Code“.')).toBeVisible();
    await form.getByRole('radio', { name: 'QR-Code' }).click();
    await form.getByRole('button', { name: 'Speichern' }).click();
    await expect.poll(() => cardNames(page)).toContain('Bücherei Süd');
    await expect(host(page).getByRole('radio', { name: 'Karten · 3' })).toBeVisible();
  });
});
