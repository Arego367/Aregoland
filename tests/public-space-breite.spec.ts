import { test, expect, type Page } from '@playwright/test';

/**
 * Die erste Seite nutzt die Breite (3568, card 0.1.102 piece 9, Aras „bau so ein“).
 *
 * Bis hierher endete jede Haus-Seite bei 960 px und ließ den Rest leer. Jetzt:
 *  - Rahmen und Leiste bis 1600 px; ein Fenster und „Inhalt melden“ bleiben 960;
 *  - die Beschreibung höchstens 72ch, darunter EIN Raster (je mindestens 340 px):
 *    „Zur App“, die „oben offen“-Bausteine, dann „Bereiche“ — Kästen einer Reihe
 *    gleich hoch;
 *  - „oben offen“ ab 640 px im Kasten der Karte, darunter ohne;
 *  - der Knopf der Leiste ab 768 px höchstens 420 px, in der Mitte;
 *  - unter 640 px die Seite von vorher: eine Spalte, 32 px Abstand.
 *
 * Die Seite über ihre eigene Adresse (`public.html`), die Daten über `page.route`.
 */

function haus(blocks: Record<string, unknown>) {
  return {
    slug: 'tsv',
    space: { id: 'space-1', name: 'TSV Musterstadt', description: 'Fußball und Turnen für alle.', language: 'de', tags: [], created_at: '2026-08-12T10:00:00.000Z', al_h_id: 'AL-H-1' },
    impressum: { name: 'TSV Musterstadt e. V.', address: 'Sportweg 1\n12345 Musterstadt', contact: 'vorstand@example.org' },
    granted_at: '2026-08-27T10:00:00.000Z',
    show_member_count: false,
    events: [],
    downloads: [],
    site: { blocks },
  };
}

const BLOCKS = {
  app: {},
  willkommen: { heading: 'Willkommen beim TSV', text: 'Schön, dass du da bist.' },
  links: { items: [{ title: 'Alte Webseite', url: 'https://example.org/' }] },
  kontakt: { phone: '0123 45678', email: 'vorstand@example.org', open: true },
};

async function oeffne(page: Page, pfad = '/tsv') {
  await page.route('**/public-space/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(haus(BLOCKS)) }));
  await page.goto(pfad);
  await page.waitForSelector('h1');
}

const box = async (page: Page, sel: string) => (await page.locator(sel).first().boundingBox())!;
const zurApp = (page: Page) => page.locator('section', { has: page.getByRole('heading', { name: 'So fängst du an' }) });

test.describe('PC 1920', () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  test('Rahmen 1600, drei Kästen in einer Reihe, gleich hoch, oben offen im Kasten', async ({ page }) => {
    await oeffne(page);
    const banner = await box(page, '.bg-accent.h-36');
    expect(Math.round(banner.width)).toBe(1600);
    expect(Math.round(banner.x)).toBe(160);

    const app = (await zurApp(page).boundingBox())!;
    const willkommen = await box(page, '#bereich-willkommen');
    const kontakt = await box(page, '#bereich-kontakt');
    const bereiche = await box(page, 'section[aria-label="Bereiche"]');
    // 1600 − 2·32 Rand = 1536 → vier Spalten zu 340+: alle vier in einer Reihe.
    for (const b of [willkommen, kontakt, bereiche]) {
      expect(Math.abs(b.y - app.y), 'eine Reihe').toBeLessThan(2);
      expect(Math.abs(b.height - app.height), 'gleich hoch').toBeLessThan(2);
      expect(b.width).toBeGreaterThanOrEqual(340);
    }
    // Abstand 16 px zwischen den Kästen.
    expect(Math.round(willkommen.x - (app.x + app.width))).toBe(16);

    // Oben offen steht im Kasten der Karte.
    const stil = await page.locator('#bereich-willkommen').evaluate((el) => {
      const s = getComputedStyle(el);
      return { rand: s.borderTopWidth, ecke: s.borderTopLeftRadius, innen: s.paddingTop };
    });
    expect(stil).toEqual({ rand: '1px', ecke: '16px', innen: '16px' });

    // Die Beschreibung höchstens 72ch.
    const text = await box(page, 'p:text("Fußball und Turnen für alle.")');
    expect(text.width).toBeLessThan(1000);
  });

  test('Leiste so breit wie die Seite, der Knopf darin höchstens 420 px in der Mitte', async ({ page }) => {
    await oeffne(page, '/tsv#links');
    const leiste = page.locator('[data-app-leiste="an"]');
    await expect(leiste).toBeVisible();
    const knopf = (await leiste.getByRole('link', { name: 'App öffnen' }).boundingBox())!;
    expect(Math.round(knopf.width)).toBe(420);
    expect(Math.abs(knopf.x + knopf.width / 2 - 960)).toBeLessThan(2);
  });

  test('ein Fenster bleibt bei 960', async ({ page }) => {
    await oeffne(page, '/tsv#links');
    const kopf = await box(page, 'div.sticky.top-0');
    expect(Math.round(kopf.width)).toBe(960);
  });
});

test.describe('Tablet 800', () => {
  test.use({ viewport: { width: 800, height: 1000 } });

  test('zwei Spalten', async ({ page }) => {
    await oeffne(page);
    const app = (await zurApp(page).boundingBox())!;
    const willkommen = await box(page, '#bereich-willkommen');
    const kontakt = await box(page, '#bereich-kontakt');
    expect(Math.abs(willkommen.y - app.y)).toBeLessThan(2);
    expect(kontakt.y).toBeGreaterThan(app.y + app.height);
  });
});

test.describe('Handy 390', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('eine Spalte, 32 px Abstand, oben offen ohne Kasten', async ({ page }) => {
    await oeffne(page);
    const app = (await zurApp(page).boundingBox())!;
    const willkommen = await box(page, '#bereich-willkommen');
    expect(Math.round(app.x)).toBe(16);
    expect(Math.round(app.width)).toBe(358);
    expect(Math.round(willkommen.x)).toBe(16);
    expect(Math.round(willkommen.y - (app.y + app.height))).toBe(32);
    const stil = await page.locator('#bereich-willkommen').evaluate((el) => {
      const s = getComputedStyle(el);
      return { rand: s.borderTopWidth, innen: s.paddingTop };
    });
    expect(stil).toEqual({ rand: '0px', innen: '0px' });
  });
});
