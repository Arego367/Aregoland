import { test, expect, type Page, type CDPSession } from '@playwright/test';

/**
 * Wischen blättert im Alltag durch die Zeit (5 Alltag Modul.md 5.68,
 * 0 App Modul.md 0.1.55) — Support #109.
 *
 * Aras' Vorgabe im Wortlaut: „Ja, die Zeit Blättern. Also das was ich mit den
 * Pfeilen am Datum mache." Genau das wird hier eingeklagt: der Wisch muss
 * dieselbe Beschriftung erzeugen wie der Pfeil daneben — in allen drei
 * Ansichten, jeweils mit deren eigener Schrittweite. Ein Test gegen „irgendein
 * anderes Datum" würde eine falsche Schrittweite durchwinken.
 *
 * ## Gewischt wird mit ECHTEN Touch-Ereignissen, und das ist der Punkt
 *
 * Die erste Fassung dieses Tests baute die Geste aus einzeln abgeschickten
 * `PointerEvent`s zusammen. Sie war grün, und am Gerät passierte trotzdem
 * nichts: von Hand abgeschickte Ereignisse laufen an der Gesten-Erkennung des
 * Browsers vorbei. Der echte Browser stuft eine waagerechte Bewegung nach dem
 * ersten Zucken als Scroll-Versuch ein, bricht die Zeiger-Kette ab und schickt
 * keine weiteren `pointermove` — der Wisch kam nie über seinen Mindest-Weg.
 *
 * Darum geht jede Geste hier über `Input.dispatchTouchEvent` (CDP). Das ist
 * derselbe Weg, den ein Finger nimmt: Gesten-Erkennung, Scroll-Übernahme und
 * Abbruch inklusive. Gegengeprüft — ein senkrechter Wisch rollt die Liste
 * damit wirklich (`scrollTop` 0 → 404).
 *
 * Läuft am echt gerenderten Bauteil über die baseURL gegen den Dev-Server
 * DIESES Arbeitsordners (playwright.config.ts + assert-own-dev-server.ts).
 */

test.use({ hasTouch: true });

const VOR = 'Weiter';
const ZURUECK = 'Vorheriger';

async function mount(page: Page, name: 'mountProbe' | 'mountCalendar', arg?: unknown): Promise<void> {
  await page.goto('/');
  await page.evaluate(
    async ({ name, arg }) => {
      let m: Record<string, (a?: unknown) => Promise<void>>;
      try {
        m = (await import('/tests/alltag-wischen.mount.ts')) as unknown as Record<string, (a?: unknown) => Promise<void>>;
      } catch (e) {
        throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
      }
      await m[name](arg);
    },
    { name, arg },
  );
}

/** Ein echter Finger-Wisch: aufsetzen, in Schritten ziehen, abheben. */
async function wisch(
  page: Page,
  opts: { dx: number; dy?: number; at?: { x: number; y: number } },
): Promise<void> {
  const start = opts.at ?? { x: 400, y: 500 };
  const cdp: CDPSession = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: start.x, y: start.y }] });
  const schritte = 10;
  for (let i = 1; i <= schritte; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: start.x + (opts.dx * i) / schritte, y: start.y + ((opts.dy ?? 0) * i) / schritte }],
    });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(120);
}

/** Die Datums-Beschriftung zwischen den beiden Pfeilen der Kopfleiste. */
async function datumsText(page: Page): Promise<string> {
  return (
    await page.getByRole('button', { name: ZURUECK }).evaluate((el) => el.nextElementSibling?.textContent?.trim() ?? '')
  );
}

/** Mittelpunkt der Inhaltsfläche — unterhalb des Kopfes, in der Liste. */
async function inhaltsMitte(page: Page): Promise<{ x: number; y: number }> {
  const groesse = page.viewportSize()!;
  return { x: Math.round(groesse.width / 2), y: Math.round(groesse.height * 0.7) };
}

/** Ein Wisch muss dasselbe Datum erzeugen wie der Pfeil daneben. */
async function pfeilUndWischGleich(page: Page): Promise<void> {
  const at = await inhaltsMitte(page);
  const start = await datumsText(page);
  expect(start, 'keine Datums-Beschriftung im Kopf gefunden').not.toBe('');

  await page.getByRole('button', { name: VOR }).click();
  const nachPfeilVor = await datumsText(page);
  expect(nachPfeilVor, 'der Pfeil selbst blättert nicht').not.toBe(start);
  await page.getByRole('button', { name: ZURUECK }).click();
  expect(await datumsText(page)).toBe(start);

  // Wisch nach LINKS holt das Nächste herein (Leserichtung links-nach-rechts).
  await wisch(page, { dx: -180, at });
  expect(await datumsText(page), 'Wisch nach links blättert nicht wie der Vor-Pfeil').toBe(nachPfeilVor);

  await wisch(page, { dx: 180, at });
  expect(await datumsText(page), 'Wisch nach rechts blättert nicht wie der Zurück-Pfeil').toBe(start);
}

test('Alltag: Wisch blättert einen Tag — wie die Pfeile', async ({ page }) => {
  await mount(page, 'mountCalendar');
  // Der Schirm schlägt von sich aus im Alltag auf (Default-Ansicht).
  await expect(page.getByRole('tab', { name: 'Alltag' })).toHaveAttribute('aria-selected', 'true');
  await pfeilUndWischGleich(page);

  // Und die Schrittweite selbst. Pfeil und Wisch teilen sich `navigate()` —
  // wäre der Schritt zwei Tage, wäre er es für BEIDE, und der Vergleich oben
  // würde ihn durchwinken. Darum hier gegen den Kalender geprüft, nicht
  // gegeneinander.
  const morgen = new Date();
  morgen.setDate(morgen.getDate() + 1);
  await wisch(page, { dx: -180, at: await inhaltsMitte(page) });
  expect(await datumsText(page), 'ein Schritt im Alltag ist nicht genau ein Tag').toMatch(
    new RegExp(`\\b${morgen.getDate()}\\.`),
  );
});

test('Alltag: senkrecht rollt die Liste weiter — der Wisch fängt sie nicht ab', async ({ page }) => {
  await mount(page, 'mountCalendar');
  const at = await inhaltsMitte(page);
  const datumVorher = await datumsText(page);
  const rollerStand = () =>
    page.evaluate(
      ({ x, y }) => {
        const el = document.elementFromPoint(x, y) as HTMLElement | null;
        return el?.closest('.overflow-y-auto')?.scrollTop ?? -1;
      },
      at,
    );

  expect(await rollerStand(), 'die Liste steht nicht am Anfang').toBe(0);
  await wisch(page, { dx: 0, dy: -220, at });

  expect(await rollerStand(), 'senkrechter Wisch hat die Liste nicht gerollt').toBeGreaterThan(50);
  expect(await datumsText(page), 'senkrechtes Rollen hat den Tag weitergeblättert').toBe(datumVorher);
});

test('Monat: Wisch blättert einen Monat — wie die Pfeile', async ({ page }) => {
  await mount(page, 'mountCalendar');
  await page.getByRole('tab', { name: 'Monat' }).click();
  await pfeilUndWischGleich(page);

  // Schrittweite: zwölf Schritte vorwärts stehen wieder auf demselben Monat.
  // Prüft den Schritt, ohne die Monatsnamen der Sprache nachzubauen.
  const [monatStart] = (await datumsText(page)).split(' ');
  for (let i = 0; i < 12; i++) await page.getByRole('button', { name: VOR }).click();
  const [monatSpaeter] = (await datumsText(page)).split(' ');
  expect(monatSpaeter, 'ein Schritt im Monat ist nicht genau ein Monat').toBe(monatStart);
});

test('Tage: Wisch blättert eine Tage-Seite — wie die Pfeile', async ({ page }) => {
  await mount(page, 'mountCalendar');
  await page.getByRole('tab', { name: 'Tage' }).click();
  await pfeilUndWischGleich(page);
});

test('Tage: der Termin-Zug bricht den Wisch nicht — und umgekehrt', async ({ page }) => {
  await mount(page, 'mountCalendar');
  await page.getByRole('tab', { name: 'Tage' }).click();

  const pille = page.getByRole('button', { name: /Zahnarzt/ }).first();
  await expect(pille, 'kein Termin im Tages-Raster — der heikle Fall fehlt').toBeVisible();
  const box = (await pille.boundingBox())!;
  const mitte = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const start = await datumsText(page);

  // Langdruck auf die Pille (250 ms), dann waagerecht weiterziehen: das ist ein
  // ZUG (5.35), kein Wisch. Beide Gesten kommen mit demselben Finger und legen
  // denselben Weg zurück — der Zug hat Vorrang, die Ansicht darf nicht blättern.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: mitte.x, y: mitte.y }] });
  await page.waitForTimeout(400); // Langdruck reift aus
  for (let i = 1; i <= 10; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: mitte.x - (180 * i) / 10, y: mitte.y }],
    });
  }

  // Der Zug läuft wirklich — die gezogene Pille blasst ab (`isDragging`).
  // Ohne diese Prüfung könnte der Test auch grün sein, weil der Zug GAR NICHT
  // angesprungen ist, und dann prüft er den heiklen Fall gar nicht.
  await expect(pille, 'der Termin-Zug ist nicht angesprungen').toHaveCSS('opacity', '0.4');

  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(150);
  expect(await datumsText(page), 'ein Termin-Zug hat die Ansicht weitergeblättert').toBe(start);

  // Und der Wisch daneben tut es weiterhin — der Zug hat ihn nicht dauerhaft
  // stillgelegt.
  await wisch(page, { dx: -180, at: await inhaltsMitte(page) });
  expect(await datumsText(page), 'nach einem Zug wischt es nicht mehr').not.toBe(start);
});

test('die Pfeile bleiben bedienbar und treffbar (R5)', async ({ page }) => {
  await mount(page, 'mountCalendar');
  for (const reiter of ['Alltag', 'Monat', 'Tage']) {
    if (reiter !== 'Alltag') await page.getByRole('tab', { name: reiter }).click();
    for (const name of [ZURUECK, VOR]) {
      const knopf = page.getByRole('button', { name });
      await expect(knopf, `${reiter}: „${name}" fehlt`).toBeVisible();
      const box = await knopf.boundingBox();
      expect(box!.width, `${reiter}/${name}: Tap-Ziel zu schmal`).toBeGreaterThanOrEqual(44);
      expect(box!.height, `${reiter}/${name}: Tap-Ziel zu niedrig`).toBeGreaterThanOrEqual(44);
    }
  }
});

/** Mittelpunkt eines Prüfstand-Elements. */
async function mitteVon(page: Page, testid: string): Promise<{ x: number; y: number }> {
  const b = (await page.getByTestId(testid).boundingBox())!;
  return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + Math.min(b.height / 2, 30)) };
}

test('Baustein: was ein Wisch ist — und was keiner', async ({ page }) => {
  await mount(page, 'mountProbe');
  const log = page.getByTestId('wisch-log');
  const at = await mitteVon(page, 'wisch-flaeche');

  await wisch(page, { dx: -180, at });
  await expect(log).toHaveText('vor');

  await wisch(page, { dx: 180, at });
  await expect(log).toHaveText('vor,zurueck');

  // Zu kurz — unter dem Mindest-Weg passiert nichts.
  await wisch(page, { dx: -40, at });
  await expect(log).toHaveText('vor,zurueck');

  // Zu steil — das wollte scrollen (und rollt weiterhin).
  await wisch(page, { dx: -100, dy: 200, at });
  await expect(log).toHaveText('vor,zurueck');
});

test('Baustein: die Maus blättert nicht', async ({ page }) => {
  await mount(page, 'mountProbe');
  const at = await mitteVon(page, 'wisch-flaeche');
  // Mit gedrückter Maus quer ziehen heißt Text auswählen, nicht blättern —
  // eine Maus erzeugt keine Touch-Ereignisse, also sieht der Baustein sie nie.
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(at.x - i * 18, at.y);
  await page.mouse.up();
  await expect(page.getByTestId('wisch-log')).toHaveText('');
});

test('Baustein: der Roller dazwischen rollt weiter', async ({ page }) => {
  await mount(page, 'mountProbe');
  const at = await mitteVon(page, 'wisch-flaeche');
  const stand = () => page.getByTestId('wisch-roller').evaluate((el) => el.scrollTop);

  expect(await stand()).toBe(0);
  await wisch(page, { dx: 0, dy: -200, at });
  expect(await stand(), 'der Roller unter der Wisch-Fläche rollt nicht mehr').toBeGreaterThan(50);
  await expect(page.getByTestId('wisch-log'), 'Rollen wurde als Wisch gezählt').toHaveText('');
});

test('Baustein: Eingabefeld und Quer-Roller behalten ihr Streichen', async ({ page }) => {
  await mount(page, 'mountProbe');
  const log = page.getByTestId('wisch-log');

  // Quer über ein Textfeld ziehen wählt Text aus — das schlägt das Blättern.
  const feld = (await page.getByTestId('wisch-feld').boundingBox())!;
  await wisch(page, { dx: -180, at: { x: Math.round(feld.x + feld.width - 20), y: Math.round(feld.y + feld.height / 2) } });
  await expect(log).toHaveText('');

  // Ein Streifen, der selbst quer rollt, rollt — er blättert nicht zusätzlich.
  const streifen = (await page.getByTestId('wisch-streifen').boundingBox())!;
  await wisch(page, { dx: -180, at: { x: Math.round(streifen.x + streifen.width - 20), y: Math.round(streifen.y + streifen.height / 2) } });
  await expect(log).toHaveText('');

  // Daneben, auf der freien Fläche, wischt es weiterhin.
  await wisch(page, { dx: -180, at: await mitteVon(page, 'wisch-flaeche') });
  await expect(log).toHaveText('vor');
});

test('Baustein: ein laufender Zug hat Vorrang', async ({ page }) => {
  await mount(page, 'mountProbe', { blocked: true });
  await wisch(page, { dx: -180, at: await mitteVon(page, 'wisch-flaeche') });
  await expect(page.getByTestId('wisch-log')).toHaveText('');
});

test('Baustein: in RTL dreht sich die Bedeutung mit', async ({ page }) => {
  await mount(page, 'mountProbe', { rtl: true });
  const log = page.getByTestId('wisch-log');
  const at = await mitteVon(page, 'wisch-flaeche');
  await wisch(page, { dx: -180, at });
  await expect(log).toHaveText('zurueck');
  await wisch(page, { dx: 180, at });
  await expect(log).toHaveText('zurueck,vor');
});
