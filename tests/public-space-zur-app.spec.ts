import { test, expect, type Page } from '@playwright/test';

/**
 * Der Weg in die App auf einer öffentlichen Haus-Seite (3312o, card 0.1.102).
 *
 * Ein Fremder vom Video landet auf `aregoland.de` und fand bis hierher keinen
 * Weg in die App und keinen Link, der sich antippen ließ (3312d). Geprüft wird
 * die echte Seite über ihre eigene Adresse (`public.html` + `public-main.tsx`);
 * die Haus-Daten kommen über `page.route`, ein Signaling-Server ist nicht nötig.
 *
 *  - die Beschreibung des Hauses steht als erster Absatz unter dem Banner;
 *  - „Zur App“: Karte mit dem Link zu app.aregoland.eu, die Programme darin
 *    nach dem Gerät des Besuchers, die feste Leiste unten erst, wenn der Knopf
 *    oben aus dem Bild ist (versteckt `inert`);
 *  - „Links“: neuer Tab, `rel="noopener noreferrer"`, der Host steht dabei;
 *  - Kontakt: Telefon als `tel:`, E-Mail als `mailto:`.
 *
 * Gegenprobe: ohne `app` keine Karte und keine Leiste; ohne `dateien` keine
 * Programme in der Karte.
 */

const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36';
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

function datei(id: string, file_name: string, size_bytes: number, public_url: string | null) {
  return {
    entry_id: id, title: file_name, description: null, version: null, file_name, size_bytes,
    content_hash: 'a'.repeat(64), public_url, seal_json: null, updated_at: '2026-10-01T10:00:00.000Z',
  };
}

function haus(blocks: Record<string, unknown>) {
  return {
    slug: 'aregoland',
    space: {
      id: 'space-1', name: 'Aregoland',
      description: 'Für jeden offen. Für Kinder sicher. Aus Europa, quelloffen, ohne Werbung.',
      language: 'de', tags: [], created_at: '2026-08-12T10:00:00.000Z', al_h_id: 'AL-H-1001D',
    },
    impressum: { name: 'Aras Wilkat', address: 'Lärchenweg 2', contact: 'info@aregoland.de' },
    granted_at: '2026-08-27T10:00:00.000Z',
    show_member_count: false,
    events: [],
    downloads: [
      datei('d1', 'Aregoland-Android-v0.0.57.apk', 769_191_004, 'https://cloud.example.org/h/a.apk'),
      datei('d2', 'Aregoland-Windows-v0.0.53.exe', 9_538_084, 'https://cloud.example.org/h/w.exe'),
      datei('d3', 'Aregoland-Linux-v0.0.53.AppImage', 90_000_000, null),
      datei('d4', 'aufnahmeantrag.pdf', 180_000, 'https://cloud.example.org/h/a.pdf'),
    ],
    site: { blocks },
  };
}

// 3312az: die Bausteine stehen hier „oben offen“ — dieser Lauf prüft ihren
// Inhalt auf der ersten Seite; Kacheln und Fenster prüft public-space-zuklappen.spec.ts.
const ALLES = {
  app: {},
  dateien: {},
  willkommen: { heading: 'Wir bauen noch', text: 'Aregoland wird gerade gebaut.' },
  links: { items: [{ title: 'Unser erstes Video', url: 'https://www.youtube.com/watch?v=abc' }], open: true },
  angebot: { heading: 'Das gibt es schon', items: [{ title: 'Chat und Anrufe', text: '' }], open: true },
  beitreten: { heading: 'Deine Wünsche', text: 'So geht es:\n1. Auf „Haus beitreten“ tippen.', invite: 'https://app.aregoland.eu/?invite=AB23CD', open: true },
  kontakt: { phone: '0151 / 506 319', email: 'info@aregoland.de', open: true },
  news: { items: Array.from({ length: 8 }, (_, i) => ({ title: `Beitrag ${i}`, text: 'Text '.repeat(80), date: '2026-10-01' })), open: true },
};

async function oeffne(page: Page, blocks: Record<string, unknown>) {
  await page.route('**/public-space/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(haus(blocks)) }));
  await page.goto('/aregoland');
  await page.waitForSelector('h1');
}

test.describe('Android-Handy', () => {
  test.use({ userAgent: ANDROID_UA, viewport: { width: 390, height: 844 } });

  test('Beschreibung, Karte, Programme für dieses Gerät, Links und Kontakt', async ({ page }) => {
    await oeffne(page, ALLES);

    // Die Beschreibung steht vor der Karte.
    const beschreibung = page.getByText('Für jeden offen. Für Kinder sicher. Aus Europa, quelloffen, ohne Werbung.');
    await expect(beschreibung).toBeVisible();
    const karte = page.locator('section', { has: page.getByRole('heading', { name: 'So fängst du an' }) });
    expect((await beschreibung.boundingBox())!.y).toBeLessThan((await karte.boundingBox())!.y);

    const knopf = karte.getByRole('link', { name: 'App öffnen' });
    await expect(knopf).toHaveAttribute('href', 'https://app.aregoland.eu');
    await expect(karte.getByText('öffnet app.aregoland.eu')).toBeVisible();

    // Die Android-Datei zuerst als ganze Zeile, mit Größe; Windows als kleiner
    // Knopf; die Linux-Datei ohne offenen Link und das PDF stehen nicht in der Karte.
    const meine = karte.getByRole('link', { name: /Android.*Für dein Gerät/ });
    await expect(meine).toHaveAttribute('href', 'https://cloud.example.org/h/a.apk');
    await expect(meine).toContainText('733,6 MB');
    await expect(karte.getByRole('link', { name: 'Windows · 9,1 MB' })).toBeVisible();
    await expect(karte.getByText(/Linux/)).toHaveCount(0);
    await expect(karte.getByText(/aufnahmeantrag/)).toHaveCount(0);

    // Links: neuer Tab, ohne Rückweg zur Seite, der Host steht dabei.
    const link = page.getByRole('link', { name: /Unser erstes Video/ });
    await expect(link).toHaveAttribute('href', 'https://www.youtube.com/watch?v=abc');
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(link).toContainText('youtube.com');

    // 3312x: „Angebot“ mit eigener Überschrift.
    await expect(page.getByRole('heading', { name: 'Das gibt es schon' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Was wir machen' })).toHaveCount(0);

    // 3312ab: „Haus beitreten“ — der Knopf führt über die Einladung, die Zeilen darunter stehen fest.
    const beitreten = page.locator('section', { has: page.getByRole('heading', { name: 'Deine Wünsche' }) });
    await expect(beitreten.getByRole('link', { name: 'Haus beitreten' })).toHaveAttribute('href', 'https://app.aregoland.eu/?invite=AB23CD');
    await expect(beitreten.getByText('Der Gründer nimmt dich von Hand auf. Das kann etwas dauern.')).toBeVisible();
    await expect(beitreten).toContainText('1. Auf „Haus beitreten“ tippen.');

    // Kontakt: antippbar.
    await expect(page.getByRole('link', { name: '0151 / 506 319' })).toHaveAttribute('href', 'tel:0151506319');
    await expect(page.getByRole('link', { name: 'info@aregoland.de' }).first()).toHaveAttribute('href', 'mailto:info@aregoland.de');
  });

  test('die feste Leiste kommt erst, wenn der Knopf oben aus dem Bild ist', async ({ page }) => {
    await oeffne(page, ALLES);
    const leiste = page.locator('[data-app-leiste]');
    await expect(leiste).toHaveAttribute('data-app-leiste', 'aus');
    // Versteckt: kein Tab-Halt, nichts für die Sprachausgabe.
    await expect(leiste).toHaveAttribute('inert', '');
    await expect(leiste).toHaveAttribute('aria-hidden', 'true');

    await page.mouse.wheel(0, 2500);
    await expect(leiste).toHaveAttribute('data-app-leiste', 'an');
    await expect(leiste).not.toHaveAttribute('inert', '');
    await expect(leiste.getByRole('link', { name: 'App öffnen' })).toHaveAttribute('href', 'https://app.aregoland.eu');

    // Ganz unten verdeckt sie die Rechts-Verweise der Fußzeile nicht.
    await page.mouse.wheel(0, 20000);
    const fuss = await page.getByRole('link', { name: 'Nutzungsbedingungen von Aregoland' }).boundingBox();
    const bar = await leiste.boundingBox();
    expect(fuss!.y + fuss!.height).toBeLessThanOrEqual(bar!.y + 1);

    await page.mouse.wheel(0, -40000);
    await expect(leiste).toHaveAttribute('data-app-leiste', 'aus');
  });

  test('Gegenprobe: ohne „Zur App“ keine Karte und keine Leiste; ohne „Dateien“ keine Programme', async ({ page }) => {
    const { app: _app, ...ohneApp } = ALLES;
    await oeffne(page, ohneApp);
    await expect(page.getByRole('heading', { name: 'So fängst du an' })).toHaveCount(0);
    await expect(page.locator('[data-app-leiste]')).toHaveCount(0);

    const { dateien: _dateien, ...ohneDateien } = ALLES;
    await oeffne(page, ohneDateien);
    await expect(page.getByRole('heading', { name: 'So fängst du an' })).toBeVisible();
    await expect(page.getByText('Oder als Programm laden')).toHaveCount(0);
  });
});

test.describe('Haus beitreten — Gegenprobe', () => {
  test('ohne Text oder mit einer fremden Adresse steht der Baustein nicht da', async ({ page }) => {
    await oeffne(page, { beitreten: { heading: 'Komm dazu', text: '', invite: 'https://app.aregoland.eu/?invite=AB23CD', open: true } });
    await expect(page.getByRole('link', { name: 'Haus beitreten' })).toHaveCount(0);
    await oeffne(page, { beitreten: { heading: 'Komm dazu', text: 'Hallo', invite: 'https://boese.example/?invite=AB23CD', open: true } });
    await expect(page.getByRole('link', { name: 'Haus beitreten' })).toHaveCount(0);
    // … und auch nicht als Kachel (3312az).
    await expect(page.locator('[data-kachel="beitreten"]')).toHaveCount(0);
  });
});

/**
 * 3312ae (card 0.1.102 piece 6): Dateien nach Art. Bilder als Raster mit
 * Vollbild, Videos als Spieler, der Rest zum Laden. Keine Prüfsumme, kein
 * Siegel, kein „Nur in der App zu laden“ — eine Datei ohne offenen Link steht
 * gar nicht da.
 */
test.describe('Dateien nach Art', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  const DATEIEN = [
    datei('b1', 'sommerfest.jpg', 300_000, 'https://cloud.example.org/h/b1.jpg'),
    datei('b2', 'pokal.png', 200_000, 'https://cloud.example.org/h/b2.png'),
    datei('v1', 'trainingslager.mp4', 9_000_000, 'https://cloud.example.org/h/v1.mp4'),
    datei('p1', 'aufnahmeantrag.pdf', 180_000, 'https://cloud.example.org/h/p1.pdf'),
    datei('p2', 'intern.pdf', 1_000, null),
  ];

  async function oeffneMitDateien(page: Page) {
    // Die Bilder selbst kommen nicht aus dem Netz — ein 1×1-PNG genügt.
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    await page.route('https://cloud.example.org/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: png }));
    await page.route('**/public-space/**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...haus({ dateien: { open: true } }), downloads: DATEIEN }) }));
    await page.goto('/aregoland');
    await page.waitForSelector('h1');
  }

  test('Bilder, Videos und Zum Laden — ohne Prüfsumme, Siegel und tote Zeilen', async ({ page }) => {
    await oeffneMitDateien(page);
    const bereich = page.locator('section', { has: page.getByRole('heading', { name: 'Dateien' }) });
    await expect(bereich.getByText('Bilder', { exact: true })).toBeVisible();
    await expect(bereich.getByRole('button', { name: /ansehen$/ })).toHaveCount(2);

    const video = bereich.locator('video');
    await expect(video).toHaveCount(1);
    await expect(video).toHaveAttribute('preload', 'metadata');
    await expect(video).toHaveAttribute('controls', '');
    expect(await video.getAttribute('autoplay'), 'ein Film startet nie von selbst').toBeNull();
    expect(await video.getAttribute('loop')).toBeNull();

    await expect(bereich.getByText('Zum Laden', { exact: true })).toBeVisible();
    await expect(bereich.getByRole('link', { name: 'aufnahmeantrag.pdf laden' })).toHaveAttribute('href', 'https://cloud.example.org/h/p1.pdf');
    await expect(bereich.getByText('intern.pdf')).toHaveCount(0);
    await expect(bereich.getByText('Die Dateien liegen im Speicher des Hauses. Aregoland prüft ihren Inhalt nicht.')).toBeVisible();

    const text = await bereich.innerText();
    for (const weg of ['SHA-256', 'Siegel', 'Nur in der App zu laden', 'nachrechnen']) {
      expect(text, `„${weg}“ steht nicht mehr auf der Seite`).not.toContain(weg);
    }
  });

  test('ein Bild groß: blättern, Escape schließt, der Fokus kommt zurück', async ({ page }) => {
    await oeffneMitDateien(page);
    const kachel = page.getByRole('button', { name: 'sommerfest.jpg ansehen' });
    await kachel.click();
    const gross = page.getByRole('dialog', { name: 'sommerfest.jpg' });
    await expect(gross).toBeVisible();
    await expect(gross.getByRole('button', { name: 'Schließen' })).toBeFocused();
    await expect(gross.getByRole('button', { name: /Zurück/ })).toBeDisabled();
    await expect(gross.getByRole('link', { name: /Laden/ })).toHaveAttribute('href', 'https://cloud.example.org/h/b1.jpg');

    await gross.getByRole('button', { name: /Weiter/ }).click();
    await expect(page.getByRole('dialog', { name: 'pokal.png' })).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('dialog', { name: 'sommerfest.jpg' })).toBeVisible();

    for (const knopf of await page.getByRole('dialog').locator('button, a').all()) {
      const box = await knopf.boundingBox();
      expect(box!.height, 'Tap-Ziel im Vollbild').toBeGreaterThanOrEqual(44);
    }

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(kachel).toBeFocused();
  });
});

test.describe('iPhone', () => {
  test.use({ userAgent: IPHONE_UA, viewport: { width: 390, height: 844 } });

  test('kein Programm für dieses Gerät: ein Satz, die anderen als kleine Knöpfe', async ({ page }) => {
    await oeffne(page, ALLES);
    await expect(page.getByText('Für dein iPhone gibt es kein Programm. Im Browser geht alles.')).toBeVisible();
    await expect(page.getByText('Für dein Gerät')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Android · 733,6 MB' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Windows · 9,1 MB' })).toBeVisible();
  });
});
