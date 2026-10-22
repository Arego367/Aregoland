import { test, expect, type Page } from '@playwright/test';

/**
 * Die erste Seite bleibt kurz (3312az, card 0.1.102 piece 7, Aras 3312aw).
 *
 * Oben stehen Banner, Beschreibung, „Zur App“ und die Bausteine, die der
 * Gründer „oben offen“ gestellt hat — ohne Angabe nur Willkommen. Alles andere
 * steht als Kachel; eine Kachel öffnet den Bereich als eigenes Fenster unter
 * `#<bereich>`. Impressum und Rechtstexte sind EINE Kachel „Rechtliches“.
 * Der Besucher stellt „Groß/Klein“ ein, nur in diesem Browser.
 *
 * Und die Leiste „App öffnen“ verdeckt nie etwas: unten bleibt ihre gemessene
 * Höhe plus 16 px frei (Aras' Bild in 3312aw zeigte die Fußzeile darunter).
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
    events: [{ post_id: 'e1', title: 'Sommerfest', event_date: '2099-07-01', event_time: '14:00', event_end_time: null, event_location: 'Sportplatz', description: '', rrule: null, updated_at: '2026-10-01T10:00:00.000Z' }],
    downloads: [],
    site: { blocks },
  };
}

const BLOCKS = {
  app: {},
  willkommen: { heading: 'Willkommen beim TSV', text: 'Schön, dass du da bist.' },
  links: { items: [{ title: 'Alte Webseite', url: 'https://example.org/' }] },
  angebot: { items: [{ title: 'Fußball', text: '' }, { title: 'Turnen', text: '' }] },
  kontakt: { phone: '0123 45678', email: 'vorstand@example.org' },
  news: { items: [{ title: 'Neue Trikots', text: 'Sie sind da.', date: '2026-10-01' }, { title: 'Jahreshauptversammlung', text: 'Im Vereinsheim.', date: '2026-09-01' }] },
  termine: {},
  'recht:datenschutz': { text: 'Wir verarbeiten deine Daten nur, wenn du uns schreibst.' },
};

async function oeffne(page: Page, blocks: Record<string, unknown> = BLOCKS, pfad = '/tsv') {
  await page.route('**/public-space/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(haus(blocks)) }));
  await page.goto(pfad);
  await page.waitForSelector('h1');
}

const kachel = (page: Page, id: string) => page.locator(`[data-kachel="${id}"]`);

test.describe('Handy', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('ohne Angabe steht nur Willkommen offen, der Rest als Kacheln, Rechtliches in einer', async ({ page }) => {
    await oeffne(page);
    await expect(page.getByText('Fußball und Turnen für alle.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'So fängst du an' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Willkommen beim TSV' })).toBeVisible();
    for (const id of ['links', 'angebot', 'kontakt', 'news', 'termine', 'recht']) {
      await expect(kachel(page, id), `${id} steht als Kachel`).toBeVisible();
    }
    await expect(kachel(page, 'willkommen')).toHaveCount(0);
    // Was zugeklappt ist, steht nicht offen auf der Seite.
    await expect(page.getByRole('link', { name: '0123 45678' })).toHaveCount(0);
    await expect(page.getByText('Verantwortlich')).toHaveCount(0);
    // Zahl und Vorschau auf den großen Kacheln.
    await expect(kachel(page, 'news')).toContainText('2');
    await expect(kachel(page, 'news')).toContainText('Neue Trikots');
    await expect(kachel(page, 'termine')).toContainText('Nächster: Sommerfest');
    await expect(kachel(page, 'recht')).toContainText('Impressum · Datenschutz');
    // Auf dem Handy zwei je Reihe.
    const a = await kachel(page, 'links').boundingBox();
    const b = await kachel(page, 'angebot').boundingBox();
    const c = await kachel(page, 'kontakt').boundingBox();
    expect(Math.abs(a!.y - b!.y)).toBeLessThan(2);
    expect(c!.y).toBeGreaterThan(a!.y + 10);
    for (const id of ['links', 'news', 'recht']) {
      expect((await kachel(page, id).boundingBox())!.height, 'Kachel mindestens 84 px').toBeGreaterThanOrEqual(84);
    }
  });

  test('„oben offen“ des Gründers zählt — in beide Richtungen', async ({ page }) => {
    await oeffne(page, { ...BLOCKS, willkommen: { ...BLOCKS.willkommen, open: false }, kontakt: { ...BLOCKS.kontakt, open: true } });
    await expect(kachel(page, 'willkommen')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Willkommen beim TSV' })).toHaveCount(0);
    await expect(kachel(page, 'kontakt')).toHaveCount(0);
    await expect(page.getByRole('link', { name: '0123 45678' })).toHaveAttribute('href', 'tel:012345678');
  });

  test('eine Kachel öffnet ihr Fenster: eigene Adresse, Zurück-Pfeil, Leiste von Anfang an', async ({ page }) => {
    await oeffne(page);
    await page.mouse.wheel(0, 400);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
    const vorher = await page.evaluate(() => window.scrollY);
    await kachel(page, 'kontakt').click();
    await expect(page).toHaveURL(/#kontakt$/);
    await expect(page.getByRole('heading', { name: 'Kontakt', level: 1 })).toBeFocused();
    await expect(page.getByRole('link', { name: '0123 45678' })).toHaveAttribute('href', 'tel:012345678');
    await expect(page.locator('[data-app-leiste]')).toHaveAttribute('data-app-leiste', 'an');
    await expect(page.getByRole('heading', { name: 'So fängst du an' })).toHaveCount(0);
    const zurueck = page.getByRole('button', { name: 'Zurück' });
    expect((await zurueck.boundingBox())!.height).toBeGreaterThanOrEqual(44);

    await zurueck.click();
    await expect(page).not.toHaveURL(/#kontakt/);
    await expect(kachel(page, 'kontakt')).toBeFocused();
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - vorher)).toBeLessThan(40);

    // Der Zurück-Knopf des Browsers tut dasselbe.
    await kachel(page, 'news').click();
    await expect(page).toHaveURL(/#news$/);
    await page.goBack();
    await expect(kachel(page, 'news')).toBeVisible();
  });

  test('ein Gründer kann direkt auf …#termine verweisen; Zurück führt auf die Seite', async ({ page }) => {
    await oeffne(page, BLOCKS, '/tsv#termine');
    await expect(page.getByRole('heading', { name: 'Termine', level: 1 })).toBeVisible();
    await expect(page.getByText('Sommerfest')).toBeVisible();
    await page.getByRole('button', { name: 'Zurück' }).click();
    await expect(page.getByRole('heading', { name: 'So fängst du an' })).toBeVisible();
    expect(new URL(page.url()).hash).toBe('');
  });

  test('„Rechtliches“: Impressum zuerst, dann die Rechtstexte; die Fußzeile führt hin', async ({ page }) => {
    await oeffne(page);
    await page.getByRole('link', { name: 'Impressum dieses Hauses' }).click();
    await expect(page).toHaveURL(/#recht$/);
    const ueberschriften = await page.getByRole('heading', { level: 2 }).allTextContents();
    expect(ueberschriften.slice(0, 2)).toEqual(['Impressum', 'Datenschutz']);
    await expect(page.getByText('TSV Musterstadt e. V.')).toBeVisible();
    // Der alte Anker des Datenschutz-Abschnitts führt ins selbe Fenster.
    await oeffne(page, BLOCKS, '/tsv#recht-datenschutz');
    await expect(page.getByRole('heading', { name: 'Rechtliches', level: 1 })).toBeVisible();
  });

  test('Groß/Klein: der Besucher stellt ein, der Browser merkt es sich', async ({ page }) => {
    await oeffne(page);
    const gross = page.getByRole('button', { name: 'Groß' });
    const klein = page.getByRole('button', { name: 'Klein' });
    await expect(gross).toHaveAttribute('aria-pressed', 'true');
    await klein.click();
    await expect(klein).toHaveAttribute('aria-pressed', 'true');
    await expect(kachel(page, 'news')).not.toContainText('Neue Trikots');
    // Klein: mehr je Reihe als die zwei bei Groß.
    const tops = await page.locator('[data-kachel]').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    expect(tops.filter((t) => t === tops[0]).length).toBeGreaterThanOrEqual(3);
    // Der Treffbereich der Wahl hält 44 px.
    const box = await klein.boundingBox();
    const mitte = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.textContent, { x: box!.x + box!.width / 2, y: box!.y - 3 });
    expect(mitte).toBe('Klein');

    await page.reload();
    await page.waitForSelector('h1');
    await expect(page.getByRole('button', { name: 'Klein' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('die Leiste verdeckt nichts: unten frei ist ihre Höhe plus 16 px', async ({ page }) => {
    await oeffne(page, { ...BLOCKS, news: { ...BLOCKS.news, open: true }, angebot: { ...BLOCKS.angebot, open: true } });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const leiste = page.locator('[data-app-leiste]');
    await expect(leiste).toHaveAttribute('data-app-leiste', 'an');
    const m = await page.evaluate(() => {
      const l = document.querySelector('[data-app-leiste]') as HTMLElement;
      const rahmen = l.closest('.min-h-screen') as HTMLElement;
      const links = [...document.querySelectorAll('a')].filter((a) => /von Aregoland/.test(a.textContent ?? ''));
      return {
        leisteH: l.offsetHeight,
        frei: parseFloat(getComputedStyle(rahmen).paddingBottom),
        letzterLink: links[links.length - 1].getBoundingClientRect().bottom,
        leisteKnopf: l.querySelector('a')!.getBoundingClientRect().top,
      };
    });
    expect(m.frei).toBe(m.leisteH + 16);
    expect(m.letzterLink).toBeLessThanOrEqual(m.leisteKnopf - 16);

    // Dasselbe in einem Fenster, wo die Leiste von Anfang an steht.
    await page.goto('/tsv#recht');
    await expect(page.getByRole('heading', { name: 'Rechtliches', level: 1 })).toBeVisible();
    await page.waitForTimeout(300);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(300);
    const f = await page.evaluate(() => {
      const l = document.querySelector('[data-app-leiste]') as HTMLElement;
      const links = [...document.querySelectorAll('a')].filter((a) => /von Aregoland/.test(a.textContent ?? ''));
      return { letzterLink: links[links.length - 1].getBoundingClientRect().bottom, leisteKnopf: l.querySelector('a')!.getBoundingClientRect().top };
    });
    expect(f.letzterLink).toBeLessThanOrEqual(f.leisteKnopf - 16);
  });
});

test.describe('breites Fenster', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  // Seit 3568 (card 0.1.102 piece 9) ist „Bereiche“ ein Kasten im Raster der
  // ersten Seite: die Kacheln füllen DIESEN Kasten, so viele je Reihe, wie in
  // ihm Platz ist (große Kacheln mindestens 150 px, 8 px Abstand).
  test('so viele Kacheln je Reihe, wie Platz ist', async ({ page }) => {
    await oeffne(page);
    const kasten = (await page.locator('section[aria-label="Bereiche"]').boundingBox())!;
    const tops = await page.locator('[data-kachel]').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    expect(tops.filter((t) => t === tops[0]).length).toBe(Math.floor((kasten.width + 8) / 158));
  });
});
