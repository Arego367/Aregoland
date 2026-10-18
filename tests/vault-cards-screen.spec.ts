import { test, expect, type Page } from '@playwright/test';
import { deflateRawSync } from 'node:zlib';

/** A one-file `.pkpass` (pass.json deflated, as issuers pack it). */
function pkpass(pass: object): Buffer {
  const data = Buffer.from(JSON.stringify(pass));
  const packed = deflateRawSync(data);
  const name = Buffer.from('pass.json');
  const lh = Buffer.alloc(30);
  lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8);
  lh.writeUInt32LE(packed.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26);
  const ch = Buffer.alloc(46);
  ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10);
  ch.writeUInt32LE(packed.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(name.length, 28);
  const cd = Buffer.concat([ch, name]);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(30 + name.length + packed.length, 16);
  return Buffer.concat([lh, name, packed, cd, end]);
}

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
 *   - Strichcode scannen (597bf): die Kamera zeigt einen Code-39-Strichcode,
 *     der echte Leser liest ihn, die Karte behält Code 39
 *   - Die Leiste (597cl, 0.1.108): Zahnrad öffnet Tresor-Einstellungen auch
 *     im Browser, „… im Menü zeigen" nimmt einen eingebauten Filter aus dem
 *     Menü, ein eigener Filter mit Einträgen von Hand zeigt genau diese,
 *     der Filter-Knopf trägt den Namen und den Punkt, Löschen behält die Einträge
 *   - Aus einem Bild (597bh): ein Bildschirmfoto mit dem QR-Code als kleinem
 *     Teil füllt das Ticket; ein Bild ohne Code wird klar abgesagt
 *   - Wallet-Datei (597bg): ein Konzert-Pass füllt das Ticket, eine
 *     Kundenkarte die Karte; ein Pass nur mit Aztec wird klar abgesagt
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

/** 597cl: the filter is a menu behind the icon button in the bar. */
async function pickFilter(page: Page, name: string): Promise<void> {
  await host(page).getByRole('button', { name: /^Filter: / }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

/** 597cl: the magnifier opens the search row in the bar's place. */
async function search(page: Page, q: string): Promise<void> {
  if (!(await host(page).getByRole('searchbox').count())) await host(page).getByRole('button', { name: 'Suchen' }).click();
  await host(page).getByRole('searchbox').fill(q);
}
const cardNames = (page: Page) => page.evaluate(async (m) => (await import(m)).cardNames(), MODUL);

test.describe('Tresor: Karten und Tickets', () => {
  test('Liste: Filter, Abschnitte, Heute, Vergangen', async ({ page }) => {
    await mount(page);
    await expect(host(page).getByRole('button', { name: 'Filter: Alle' })).toBeVisible();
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
    await pickFilter(page, 'Karten');
    await expect(host(page).getByText('GitHub')).toHaveCount(0);
    await expect(host(page).getByRole('list', { name: 'Tickets · nach Datum' })).toHaveCount(0);
    await expect(host(page).getByRole('list', { name: 'Kundenkarten' }).getByRole('listitem')).toHaveCount(2);
    // Suche über den Ort.
    await pickFilter(page, 'Alle');
    await search(page, 'olympia');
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
    await expect(host(page).getByRole('list', { name: 'Kundenkarten' }).getByRole('listitem')).toHaveCount(1);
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
    await host(page).getByRole('button', { name: 'Neu' }).click();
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
    await expect(host(page).getByRole('list', { name: 'Kundenkarten' }).getByRole('listitem')).toHaveCount(3);
  });

  test('Wallet-Datei: Ticket und Karte ausgefüllt, Aztec abgesagt', async ({ page }) => {
    await mount(page);
    const pick = async (pass: object) => {
      await host(page).getByRole('button', { name: 'Neu' }).click();
      await page.getByTestId('wallet-file').setInputFiles({ name: 'ticket.pkpass', mimeType: 'application/vnd.apple.pkpass', buffer: pkpass(pass) });
    };
    await pick({ organizationName: 'DB', boardingPass: {}, barcodes: [{ format: 'PKBarcodeFormatAztec', message: 'x' }] });
    await expect(page.getByText('Diese Wallet-Datei trägt einen Code, den Aregoland noch nicht zeigen kann (Aztec oder PDF417). Behalte sie dort, wo sie herkommt.')).toBeVisible();
    await page.keyboard.press('Escape');

    await pick({
      barcodes: [{ format: 'PKBarcodeFormatQR', message: 'AERZTE-1' }],
      semantics: { eventName: 'Die Ärzte', eventStartDate: '2026-12-05T19:30:00+01:00', venueName: 'Uber Arena Berlin' },
      eventTicket: {},
    });
    const form = page.getByRole('dialog', { name: 'Ticket' });
    await expect(form.getByText('Aus der Wallet-Datei übernommen. Prüfen, dann speichern.')).toBeVisible();
    await expect(form.getByLabel('Was')).toHaveValue('Die Ärzte');
    await expect(form.getByLabel('Ort (freiwillig)')).toHaveValue('Uber Arena Berlin');
    await form.getByRole('button', { name: 'Speichern' }).click();
    await expect.poll(() => cardNames(page)).toContain('Die Ärzte');
    await expect(host(page).getByRole('list', { name: 'Tickets · nach Datum' })).toContainText('Die Ärzte');

    await pick({ organizationName: 'Fitnessstudio', storeCard: {}, barcodes: [{ format: 'PKBarcodeFormatCode128', message: 'FIT-0042' }] });
    const card = page.getByRole('dialog', { name: 'Kundenkarte' });
    await expect(card.getByText('Aus der Wallet-Datei übernommen. Prüfen, dann speichern.')).toBeVisible();
    await expect(card.getByLabel('Nummer')).toHaveValue('FIT-0042');
    await card.getByRole('button', { name: 'Speichern' }).click();
    await expect.poll(() => cardNames(page)).toContain('Fitnessstudio');
  });

  test('Strichcode scannen: Nummer und Art kommen aus der Kamera', async ({ page }) => {
    await mount(page);
    await page.evaluate(async (m) => (await import(m)).stageBarcodeCamera('LIB-0042', 'code39'), MODUL);
    await host(page).getByRole('button', { name: 'Neu' }).click();
    await page.getByRole('button', { name: /Strichcode der Karte scannen/ }).click();
    const form = page.getByRole('dialog', { name: 'Kundenkarte' });
    await expect(form.getByText('Strichcode erkannt.')).toBeVisible({ timeout: 15_000 });
    await expect(form.getByLabel('Nummer')).toHaveValue('LIB-0042');
    await form.getByLabel('Name').fill('Bücherei');
    await form.getByRole('button', { name: 'Speichern' }).click();
    await expect.poll(async () => (await page.evaluate(async (m) => (await import(m)).cardCodes(), MODUL))['Bücherei']).toBe('code39:LIB-0042');
    await host(page).getByRole('button', { name: /^Bücherei/ }).click();
    await expect(page.getByRole('dialog', { name: 'Bücherei' }).getByRole('img', { name: 'Strichcode von Bücherei' })).toBeVisible();
  });

  test('Strichcode mit Leerzeichen bleibt, wie er gelesen wurde (3384j)', async ({ page }) => {
    await mount(page);
    await page.evaluate(async (m) => (await import(m)).stageBarcodeCamera('A1 B2.$', 'code39'), MODUL);
    await host(page).getByRole('button', { name: 'Neu' }).click();
    await page.getByRole('button', { name: /Strichcode der Karte scannen/ }).click();
    const form = page.getByRole('dialog', { name: 'Kundenkarte' });
    await expect(form.getByText('Strichcode erkannt.')).toBeVisible({ timeout: 15_000 });
    await expect(form.getByLabel('Nummer')).toHaveValue('A1 B2.$');
    await form.getByLabel('Name').fill('Verein');
    await form.getByRole('button', { name: 'Speichern' }).click();
    await expect.poll(async () => (await page.evaluate(async (m) => (await import(m)).cardCodes(), MODUL))['Verein']).toBe('code39:A1 B2.$');
  });

  test('Aus einem Bild: QR-Code im Bildschirmfoto, ohne Code abgesagt', async ({ page }) => {
    await mount(page);
    // A phone screenshot (1080 × 2000) with the ticket's QR as a small part of it.
    const shot = async (withCode: boolean) => {
      const b64 = await page.evaluate(async (code) => {
        const { encodeQr } = await import('/src/app/lib/qr-encode.ts');
        const c = document.createElement('canvas');
        c.width = 1080;
        c.height = 2000;
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = '#f2f2f2';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.fillStyle = '#333';
        ctx.font = '48px sans-serif';
        ctx.fillText('Dein Ticket · Die Ärzte · 05.12.2026', 60, 200);
        if (code) {
          const m = encodeQr('https://tickets.example/t/AERZTE-7781');
          const cell = 9;
          const x0 = 300, y0 = 700;
          ctx.fillStyle = '#fff';
          ctx.fillRect(x0 - 40, y0 - 40, m.length * cell + 80, m.length * cell + 80);
          ctx.fillStyle = '#000';
          m.forEach((row, y) => row.forEach((dark, x) => { if (dark) ctx.fillRect(x0 + x * cell, y0 + y * cell, cell, cell); }));
        }
        return c.toDataURL('image/png').split(',')[1];
      }, withCode);
      return Buffer.from(b64, 'base64');
    };
    await host(page).getByRole('button', { name: 'Neu' }).click();
    await page.getByTestId('ticket-picture').setInputFiles({ name: 'leer.png', mimeType: 'image/png', buffer: await shot(false) });
    await expect(page.getByText('In diesem Bild hat Aregoland keinen QR-Code gefunden. Nimm ein Bild, auf dem der Code ganz und scharf zu sehen ist.')).toBeVisible();
    await page.getByTestId('ticket-picture').setInputFiles({ name: 'ticket.png', mimeType: 'image/png', buffer: await shot(true) });
    const form = page.getByRole('dialog', { name: 'Ticket' });
    await expect(form.getByText('QR-Code erkannt.')).toBeVisible();
    await form.getByLabel('Was').fill('Die Ärzte');
    await form.getByRole('button', { name: 'Speichern' }).click();
    await expect(form.getByText('Das Datum fehlt. Danach sortiert die Liste.')).toBeVisible();
    await form.getByRole('textbox', { name: 'Datum' }).fill('05.12.2026');
    await form.getByRole('button', { name: 'Speichern' }).click();
    await expect.poll(() => page.evaluate(async (m) => (await import(m)).ticketCodes(), MODUL)).toEqual({ 'Die Ärzte': 'qr:https://tickets.example/t/AERZTE-7781' });
  });

  test('Leiste: eingebaute Filter im Menü, eigener Filter von Hand, Löschen behält Einträge', async ({ page }) => {
    await mount(page);
    // The gear opens Tresor-Einstellungen in the browser too — with the card „Filter".
    await host(page).getByRole('button', { name: 'Tresor-Einstellungen' }).click();
    const settings = page.getByRole('dialog', { name: 'Tresor-Einstellungen' });
    await expect(settings.getByText('Was im Filter-Menü steht. Eigene Filter legst du selbst an.')).toBeVisible();
    await expect(settings.getByRole('switch', { name: 'Alle im Menü zeigen' })).toBeDisabled();
    await settings.getByRole('switch', { name: 'Tickets im Menü zeigen' }).click();
    await settings.getByRole('button', { name: 'Neuer Filter' }).click();
    const sheet = page.getByRole('dialog', { name: 'Neuer Filter' });
    await sheet.getByRole('button', { name: 'Speichern' }).click();
    await expect(sheet.getByText('Gib dem Filter einen Namen.')).toBeVisible();
    await sheet.getByLabel('Name').fill('Arbeit');
    await sheet.getByRole('checkbox', { name: 'GitHub' }).click();
    await sheet.getByRole('checkbox', { name: 'Payback' }).click();
    await sheet.getByRole('button', { name: 'Speichern' }).click();
    await expect(settings.getByText('2 Einträge')).toBeVisible();
    await expect(settings.getByText('4 eingebaut · 1 eigene')).toBeVisible();
    await settings.getByRole('button', { name: 'Schließen' }).first().click();

    // The menu: Tickets is gone, „Arbeit" stands below the built-in ones.
    await host(page).getByRole('button', { name: 'Filter: Alle' }).click();
    await expect(page.getByRole('menuitem', { name: 'Tickets', exact: true })).toHaveCount(0);
    await page.getByRole('menuitem', { name: 'Arbeit', exact: true }).click();
    await expect(host(page).getByRole('button', { name: 'Filter: Arbeit' })).toBeVisible();
    await expect(host(page).locator('li')).toHaveCount(2);
    await expect(host(page).locator('li', { hasText: 'GitHub' })).toHaveCount(1);
    await expect(host(page).locator('li', { hasText: 'Payback' })).toHaveCount(1);
    await expect(host(page).getByText('Vergangen')).toHaveCount(0);

    // „Filter bearbeiten …" leads to the settings; deleting the filter keeps its entries.
    await host(page).getByRole('button', { name: 'Filter: Arbeit' }).click();
    await page.getByRole('menuitem', { name: 'Filter bearbeiten …' }).click();
    await page.getByRole('dialog', { name: 'Tresor-Einstellungen' }).getByRole('button', { name: 'Arbeit bearbeiten' }).click();
    await page.getByRole('dialog', { name: 'Filter bearbeiten' }).getByRole('button', { name: 'Löschen' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Löschen' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: /löschen/i }).last().click();
    await expect(page.getByRole('dialog', { name: 'Tresor-Einstellungen' }).getByText('0 eingebaut · 0 eigene')).toHaveCount(0);
    await page.getByRole('dialog', { name: 'Tresor-Einstellungen' }).getByRole('button', { name: 'Schließen' }).first().click();
    await expect(host(page).getByRole('button', { name: 'Filter: Alle' })).toBeVisible();
    expect(await cardNames(page)).toContain('Payback');
    await expect(host(page).locator('li', { hasText: 'GitHub' })).toHaveCount(1);
  });
});
