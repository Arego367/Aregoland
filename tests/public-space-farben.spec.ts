import { test, expect, type Page } from '@playwright/test';

/**
 * Die Farben der oeffentlichen Haus-Seite (Deckblatt 1436).
 *
 * WARUM ES DIESEN LAUF GIBT. Bis 1436 stand die Seite fest im Hell-Theme: sie
 * lud zwar dieselben Farb-Rollen wie die App, aber niemand setzte die Klasse
 * `.dark`/`.light` ans <html> — ohne sie greifen die Hell-Kanaele als Vorgabe,
 * und heraus kam das weisse Blatt, das Aras gemeldet hat (1420ao). Der Fehler
 * war unsichtbar: kein Bau bricht ab, kein Lauf wird rot, die Seite sieht bloss
 * nach nichts aus.
 *
 * GEMESSEN WIRD DIE ECHTE SEITE ueber ihre eigene Adresse — `public.html` samt
 * Kopf-Skript und dem Einstieg `public-main.tsx`. Genau daran haengt die
 * Zusicherung: das Farbschema entsteht VOR dem Rumpf, im Kopf des Dokuments.
 * Wer `PublicSpace` stattdessen in die App-Huelle mountet, misst deren
 * Theme-Klasse und sieht von alldem nichts (die Seiten-Spec tut das, und sie
 * soll es auch — sie misst etwas anderes).
 *
 * Die Haus-Daten kommen aus der Leitung (`page.route`), damit kein
 * Signaling-Server noetig ist.
 */

const HAUS = {
  slug: 'tischlerei-vogt',
  space: {
    id: 'space-1', name: 'Tischlerei Vogt', description: '', language: 'de',
    tags: [], created_at: '2026-05-12T10:00:00.000Z', al_h_id: 'AL-H-4192',
    member_count: 4,
  },
  impressum: { name: 'Tischlerei Vogt', address: 'Am Mühlgraben 14', contact: 'kontakt@example.org' },
  granted_at: '2026-05-12T10:00:00.000Z',
  show_member_count: true,
  events: [{
    post_id: 'e1', title: 'Tag der offenen Werkstatt', event_date: '2026-09-14',
    event_time: '10:00', event_location: 'Am Mühlgraben 14', event_end_time: '16:00',
    description: 'Hobeln, sägen, fragen.', rrule: null, updated_at: '2026-08-01T10:00:00.000Z',
  }],
  downloads: [{
    entry_id: 'd1', title: 'Preisliste 2026', description: 'Stundensätze', version: 'v3',
    file_name: 'preisliste-2026.pdf', size_bytes: 188_600,
    content_hash: '9f2c4b18ae0d7315c6ab84e2f0d91c73be5a2f88d417609ecb3a5d21f8470b6e',
    public_url: 'https://example.org/p.pdf',
    seal_json: JSON.stringify({ founder_id: 'GERAETE-KENNUNG' }),
    updated_at: '2026-08-01T10:00:00.000Z',
  }],
  site: {
    blocks: {
      kopf: {},
      willkommen: { heading: 'Holz, das bleibt', text: 'Seit 1998 bauen wir Möbel nach Maß.' },
      // 3312az: alles „oben offen“, damit der Lauf dieselben Stellen misst wie
      // vor dem Zuklappen; „Rechtliches“ steht immer als Kachel (und wird unten
      // zusätzlich in seinem Fenster gemessen).
      angebot: { items: [{ title: 'Möbel nach Maß', text: 'Geplant für Ihren Raum.' }], open: true },
      kontakt: { address: 'Am Mühlgraben 14', phone: '05624 / 91 44 08', email: 'kontakt@example.org', hours: 'Mo–Do 7:30–17:00', open: true },
      news: { items: [{ title: 'Betriebsurlaub', text: 'Die Werkstatt bleibt zu.', date: '2026-08-18' }], open: true },
      termine: { open: true },
      dateien: { open: true },
      'recht:datenschutz': { text: 'Kurzer Datenschutz-Text zum Anriss.' },
      impressum: { name: 'Tischlerei Vogt', address: 'Am Mühlgraben 14', contact: 'kontakt@example.org' },
    },
  },
};

// Hoher Ausschnitt: die ganze Seite auf einmal, damit die Messung jede Stelle
// sieht statt nur den ersten Bildschirm.
test.use({ viewport: { width: 1280, height: 2400 } });

async function oeffne(page: Page, schema: 'dark' | 'light' | 'no-preference', fenster = ''): Promise<void> {
  await page.emulateMedia({ colorScheme: schema });
  await page.route('**/public-space/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(HAUS) }));
  await page.goto(`/tischlerei-vogt${fenster}`);
  await page.waitForSelector('h1');
  await page.waitForTimeout(150);
}

/* ── Der Kopf des Dokuments ────────────────────────────────────────────── */

test('Der Kopf traegt beides: die Schema-Angabe und ein synchrones Skript', async ({ page }) => {
  // Mit `Accept: text/html`, sonst liefert der Dev-Server die App-Huelle: sein
  // Weg zur oeffentlichen Seite haengt genau an dieser Kopfzeile (er soll die
  // `fetch`-Aufrufe der App nicht mit HTML beantworten).
  const antwort = await page.request.get('/tischlerei-vogt', { headers: { Accept: 'text/html' } });
  const html = await antwort.text();
  const kopf = html.slice(0, html.indexOf('</head>'));

  // Die Schema-Angabe ist das, was den weissen Blitz VOR dem Stylesheet
  // verhindert — der Browser malt seine Grundflaeche danach. `dark` zuerst:
  // ohne Vorliebe nimmt er den ersten Wert.
  expect(kopf).toMatch(/<meta\s+name="color-scheme"\s+content="dark light"/);

  // Und das Skript muss im Kopf stehen UND synchron laufen. Mit `defer`,
  // `async` oder `type="module"` liefe es erst nach dem Zerlegen des Rumpfes —
  // der Besucher saehe erst die helle und dann die dunkle Fassung, also genau
  // das Aufblitzen, das hier abgestellt wird. Das faellt niemandem am
  // Bildschirm auf, der schnelles Netz hat.
  const skript = kopf.match(/<script\b[^>]*\bsrc="[^"]*public-theme\.js"[^>]*>/);
  expect(skript, 'public-theme.js fehlt im <head> von public.html').not.toBeNull();
  expect(skript![0]).not.toMatch(/\b(defer|async)\b/);
  expect(skript![0]).not.toMatch(/type="module"/);

  // Und die Datei muss auch wirklich da sein. Faellt sie aus, beantwortet nginx
  // den Pfad mit dem SPA-Rueckfall — also mit HTML unter Status 200, das der
  // Browser als Skript auszufuehren versucht und stumm verwirft. Darum am
  // Inhaltstyp gemessen, nicht am Status.
  const datei = await page.request.get('/public-theme.js');
  expect(datei.status()).toBe(200);
  expect(datei.headers()['content-type'] ?? '').toMatch(/javascript/);
});

/* ── Wer Hell/Dunkel entscheidet ───────────────────────────────────────── */

for (const [schema, erwartet] of [
  ['dark', 'dark'],
  ['light', 'light'],
  // „Keine Vorliebe" ist auf dem Web nicht von „hell" zu unterscheiden: die
  // Norm sagt ausdruecklich, dass `prefers-color-scheme: light` auch dann
  // zutrifft, wenn der Besucher nie etwas eingestellt hat — gemessen antwortet
  // Chromium genau so, und `color-scheme: dark light` loest dort ebenfalls auf
  // hell auf. Die Seite folgt damit dem Browser statt ihm zu widersprechen; ein
  // Widerspruch waere sichtbar, weil die Grundflaeche vom Browser kommt und die
  // Rollen von uns.
  ['no-preference', 'light'],
] as const) {
  test(`Farbschema „${schema}" → Klasse „${erwartet}"`, async ({ page }) => {
    await oeffne(page, schema);
    const klassen = (await page.evaluate(() => document.documentElement.className)).split(/\s+/);
    expect(klassen).toContain(erwartet);
    expect(klassen).not.toContain(erwartet === 'dark' ? 'light' : 'dark');
  });
}

test('Kennt der Browser die Frage nicht, ist die Seite dunkel wie die App', async ({ page }) => {
  // Der einzige Fall, in dem „ohne erkennbare Vorliebe" wirklich eintritt (s.o.).
  // `addInitScript` laeuft vor jedem Skript der Seite, also auch vor dem
  // Kopf-Skript — hier gibt es die Frage schlicht nicht.
  await page.addInitScript(() => {
    Object.defineProperty(window, 'matchMedia', { value: undefined, configurable: true });
  });
  await oeffne(page, 'light');
  const klassen = (await page.evaluate(() => document.documentElement.className)).split(/\s+/);
  expect(klassen).toContain('dark');
  expect(klassen).not.toContain('light');
});

test('Stellt der Besucher sein Geraet um, zieht die Seite mit', async ({ page }) => {
  await oeffne(page, 'dark');
  expect(await page.evaluate(() => document.documentElement.className)).toContain('dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.className))
    .toContain('light');
  expect(await page.evaluate(() => document.documentElement.className)).not.toContain('dark');
});

test('Jede Farbe der Seite kommt aus einer Theme-Variablen (P3)', async ({ page }) => {
  await oeffne(page, 'dark');
  // Der Vergleich laeuft gegen die MENGE der Werte, die theme.css wirklich
  // hergibt — eingesammelt zur Laufzeit vom <html>, nicht als abgeschriebene
  // Liste, die veraltet. Am Schreibweisen-Muster zu pruefen (`oklch(`) traegt
  // nicht: Tailwinds eigene Palette ist seit v4 ebenfalls OKLCH, ein
  // hineingerutschtes `bg-blue-600` saehe genauso aus wie eine Rolle.
  //
  // Ausgenommen sind die zwei theme-unabhaengigen Faelle, die die Design-Doku
  // ausdruecklich erlaubt: reines Weiss als Aufschrift auf Medien und der
  // schwarze Schleier darunter (0.1.27).
  const fremd = await page.evaluate(() => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 1;
    const ctx = cv.getContext('2d', { willReadFrequently: true })!;
    const auf = (color: string) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#000';
      ctx.fillStyle = color;
      ctx.globalCompositeOperation = 'copy';
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return `${d[0]},${d[1]},${d[2]},${d[3]}`;
    };

    const wurzel = getComputedStyle(document.documentElement);
    const erlaubt = new Set<string>([
      auf('transparent'),
      auf('#ffffff'),                       // Aufschrift auf Medien (0.1.27)
      ...[0.6, 0.75, 1].map((a) => auf(`rgba(0,0,0,${a})`)), // Medien-Schleier
    ]);
    let variablen = 0;
    for (const name of [...wurzel]) {
      if (!name.startsWith('--')) continue;
      const wert = wurzel.getPropertyValue(name).trim();
      // `CSS.supports` trennt Farben von Groessen/Zahlen — ohne das landete
      // `--font-size: 16px` als Schwarz in der Menge und machte sie stumpf.
      if (!wert || !CSS.supports('color', wert)) continue;
      variablen++;
      erlaubt.add(auf(wert));
    }
    if (variablen < 20) return [`nur ${variablen} Farb-Variablen gefunden — misst der Lauf ueberhaupt etwas?`];

    const treffer: string[] = [];
    for (const el of [...document.querySelectorAll('#root *')]) {
      const cs = getComputedStyle(el);
      for (const [was, wert] of [['Grund', cs.backgroundColor], ['Schrift', cs.color], ['Rand', cs.borderTopColor]] as const) {
        if (!erlaubt.has(auf(wert))) {
          treffer.push(`${was} ${wert} an ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 44)}`);
        }
      }
    }
    return [...new Set(treffer)];
  });
  expect(fremd, `Farben ausserhalb der Theme-Variablen: ${fremd.join(' | ')}`).toEqual([]);
});

/* ── Kontrast ──────────────────────────────────────────────────────────── */

/**
 * Kontrast jeder Textstelle AUSSERHALB des Kopf-Banners.
 *
 * Farb-Strings gehen ueber ein 1x1-Canvas, nicht ueber eine Ziffern-Regex: die
 * Rollen sind OKLCH, und eine Regex nimmt L/C/H als R/G/B — das ergibt in
 * BEIDEN Fassungen ungefaehr 1:1 und sieht wie ein grober Verstoss aus.
 * Halbdurchsichtige Flaechen (`*-soft`, `--line`) werden ueber ihre Vorfahren
 * komponiert, sonst misst man gegen die falsche Flaeche.
 *
 * Der Banner faellt hier heraus, weil dieses Verfahren ihn NICHT messen kann:
 * seine wirksame Flaeche ist der Verlauf eines GESCHWISTERS (MediaScrim), und
 * der steht in keinem Vorfahren. Er wird darum an echten Bildpunkten gemessen —
 * genau darum steht das Verfahren unten und nicht bloss ein Vermerk.
 */
async function textKontraste(page: Page, mitBanner = true) {
  return page.evaluate((mitBanner) => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 1;
    const ctx = cv.getContext('2d', { willReadFrequently: true })!;
    const toRgb = (color: string): [number, number, number, number] => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#000';
      ctx.fillStyle = color;
      ctx.globalCompositeOperation = 'copy';
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], d[3] / 255];
    };
    const relLum = (c: number[]) => {
      const f = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
    };
    const over = (fg: [number, number, number, number], bg: number[]) =>
      [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3]));
    const bgOf = (el: Element): number[] => {
      const stapel: [number, number, number, number][] = [];
      let cur: Element | null = el;
      while (cur) {
        const c = toRgb(getComputedStyle(cur).backgroundColor);
        if (c[3] > 0) stapel.push(c);
        if (c[3] >= 0.999) break;
        cur = cur.parentElement;
      }
      let grund = [255, 255, 255];
      for (let i = stapel.length - 1; i >= 0; i--) grund = over(stapel[i], grund);
      return grund;
    };

    // Der Banner wird eigens gemessen (kopfKontraste). Im Fenster eines
    // Bereichs (3312az) steht kein Banner — dort zählt alles.
    const banner = mitBanner ? document.querySelector('h1')!.parentElement!.parentElement! : document.createElement('div');
    const out: { text: string; ratio: number; size: number; bold: boolean; noetig: number }[] = [];
    for (const el of [...document.querySelectorAll('#root p, #root span, #root h1, #root h2, #root h3, #root h4, #root button, #root a, #root label')]) {
      if (banner.contains(el)) continue;
      const txt = (el.textContent ?? '').trim();
      if (!txt || el.children.length > 0) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') continue;
      const r = (el as HTMLElement).getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      let op = 1;
      for (let n: Element | null = el; n; n = n.parentElement) op *= Number(getComputedStyle(n).opacity || 1);
      const fg = toRgb(cs.color);
      const grund = bgOf(el);
      const eff = over([fg[0], fg[1], fg[2], fg[3] * op], grund);
      const [hi, lo] = [relLum(eff), relLum(grund)].sort((a, b) => b - a);
      const size = parseFloat(cs.fontSize);
      const bold = Number(cs.fontWeight) >= 700;
      out.push({
        text: txt.slice(0, 34),
        ratio: Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100,
        size, bold,
        // WCAG 1.4.3: „gross" ist ab 18.66 px fett bzw. 24 px normal.
        noetig: (bold && size >= 18.66) || size >= 24 ? 3 : 4.5,
      });
    }
    return out;
  }, mitBanner);
}

/**
 * Der Kopf ist eine Medien-Flaeche (0.1.27) mit Verlauf — die Flaeche hinter
 * seiner Aufschrift steht in KEINEM Vorfahren, sie entsteht erst beim Malen.
 * Darum hier echte Bildpunkte: Aufschrift unsichtbar schalten, den Streifen
 * fotografieren, je Textstelle den HELLSTEN Punkt in ihrem Feld nehmen (der
 * schlechteste Fall fuer weisse Schrift) und die Schrift dagegen rechnen.
 */
async function kopfKontraste(page: Page) {
  const banner = page.locator('h1').first().locator('xpath=..').locator('xpath=..');
  const bannerBox = (await banner.boundingBox())!;

  const felder = await page.evaluate(() => {
    const banner = document.querySelector('h1')!.parentElement!.parentElement!;
    const raus: { name: string; box: { x: number; y: number; width: number; height: number }; farbe: string; op: number; groesse: number; fett: boolean }[] = [];
    for (const el of [...banner.querySelectorAll('h1, p, span')]) {
      // Nur Stellen mit eigenem Text: ein `<p>`, das nur Kinder enthaelt, wird
      // ueber diese Kinder gemessen.
      const eigen = [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? '').trim());
      if (!eigen) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      const r = (el as HTMLElement).getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      let op = 1;
      for (let n: Element | null = el; n; n = n.parentElement) op *= Number(getComputedStyle(n).opacity || 1);
      raus.push({
        name: (el.textContent ?? '').trim().slice(0, 30),
        box: { x: r.x, y: r.y, width: r.width, height: r.height },
        farbe: cs.color, op,
        groesse: parseFloat(cs.fontSize),
        fett: Number(cs.fontWeight) >= 700,
      });
    }
    return raus;
  });

  // Aufschrift verstecken (nicht entfernen): dann zeigt das Foto genau die
  // Flaeche, die unter ihr liegt — samt Verlauf, wie der Browser sie malt.
  await page.evaluate(() => {
    (document.querySelector('h1')!.parentElement as HTMLElement).style.visibility = 'hidden';
  });
  const foto = await banner.screenshot();
  await page.evaluate(() => {
    (document.querySelector('h1')!.parentElement as HTMLElement).style.visibility = '';
  });

  return page.evaluate(async ({ fotoB64, bannerBox, felder }) => {
    const bild = new Image();
    await new Promise((r) => { bild.onload = r; bild.src = 'data:image/png;base64,' + fotoB64; });
    const cv = document.createElement('canvas');
    cv.width = bild.width; cv.height = bild.height;
    const ctx = cv.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(bild, 0, 0);
    const skala = bild.width / bannerBox.width;

    const mess = document.createElement('canvas');
    mess.width = mess.height = 1;
    const mctx = mess.getContext('2d', { willReadFrequently: true })!;
    const toRgb = (color: string) => {
      mctx.clearRect(0, 0, 1, 1);
      mctx.fillStyle = '#000';
      mctx.fillStyle = color;
      mctx.globalCompositeOperation = 'copy';
      mctx.fillRect(0, 0, 1, 1);
      const d = mctx.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], d[3] / 255] as [number, number, number, number];
    };
    const relLum = (c: number[]) => {
      const f = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
    };

    return felder.map((f) => {
      const x0 = Math.max(0, Math.round((f.box.x - bannerBox.x) * skala));
      const y0 = Math.max(0, Math.round((f.box.y - bannerBox.y) * skala));
      const w = Math.max(1, Math.min(Math.round(f.box.width * skala), bild.width - x0));
      const h = Math.max(1, Math.min(Math.round(f.box.height * skala), bild.height - y0));
      const d = ctx.getImageData(x0, y0, w, h).data;
      let hellster = [0, 0, 0]; let hellsteLum = -1;
      for (let i = 0; i < d.length; i += 4) {
        const l = relLum([d[i], d[i + 1], d[i + 2]]);
        if (l > hellsteLum) { hellsteLum = l; hellster = [d[i], d[i + 1], d[i + 2]]; }
      }
      const fg = toRgb(f.farbe);
      const a = fg[3] * f.op;
      const eff = [0, 1, 2].map((i) => fg[i] * a + hellster[i] * (1 - a));
      const [hi, lo] = [relLum(eff), hellsteLum].sort((a2, b2) => b2 - a2);
      return {
        text: f.name,
        grund: `rgb(${hellster.join(',')})`,
        ratio: Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100,
        noetig: (f.fett && f.groesse >= 18.66) || f.groesse >= 24 ? 3 : 4.5,
        size: f.groesse, bold: f.fett,
      };
    });
  }, { fotoB64: foto.toString('base64'), bannerBox, felder });
}

for (const schema of ['dark', 'light'] as const) {
  test(`Kontrast WCAG-AA — Fassung „${schema}"`, async ({ page }) => {
    await oeffne(page, schema);

    const texte = await textKontraste(page);
    // Ohne diese Zeile misst der Lauf womoeglich eine leere Seite und ist
    // trotzdem gruen — die Falle jeder Erhebung, die ueber eine Liste laeuft.
    expect(texte.length, 'nichts zu messen — ist die Seite ueberhaupt da?').toBeGreaterThan(25);
    const kopf = await kopfKontraste(page);
    expect(kopf.length, 'im Kopf nichts zu messen').toBeGreaterThan(1);

    const zeile = (t: { ratio: number; noetig: number; size: number; bold: boolean; text: string }) =>
      `   ${String(t.ratio).padStart(6)} : ${t.noetig}  ${Math.round(t.size)}px${t.bold ? ' fett' : ''}  „${t.text}"`;
    console.log(`\n[${schema}] ${texte.length} Textstellen, schwächste 6:\n`
      + [...texte].sort((a, b) => a.ratio - b.ratio).slice(0, 6).map(zeile).join('\n')
      + `\n[${schema}] Kopf (echte Bildpunkte, hellste Stelle im Feld):\n`
      + kopf.map((k) => `${zeile(k)}  auf ${k.grund}`).join('\n'));

    const risse = texte.filter((t) => t.ratio < t.noetig);
    expect(risse, `unter WCAG-AA: ${JSON.stringify(risse, null, 1)}`).toEqual([]);
    const kopfRisse = kopf.filter((k) => k.ratio < k.noetig);
    expect(kopfRisse, `Kopf unter WCAG-AA: ${JSON.stringify(kopfRisse, null, 1)}`).toEqual([]);
  });
}

/* 3312az: Impressum und Rechtstexte stehen jetzt im Fenster „Rechtliches“
 * (`#recht`) — dort wird dieselbe Messung gefahren. */
for (const schema of ['dark', 'light'] as const) {
  test(`Kontrast WCAG-AA im Fenster „Rechtliches“ — Fassung „${schema}"`, async ({ page }) => {
    await oeffne(page, schema, '#recht');
    await expect(page.getByRole('heading', { name: 'Rechtliches', level: 1 })).toBeVisible();
    const texte = await textKontraste(page, false);
    expect(texte.length, 'im Fenster nichts zu messen').toBeGreaterThan(8);
    const risse = texte.filter((t) => t.ratio < t.noetig);
    expect(risse, `unter WCAG-AA: ${JSON.stringify(risse, null, 1)}`).toEqual([]);
  });
}
