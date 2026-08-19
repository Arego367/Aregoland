import { test, expect, type Page } from '@playwright/test';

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
 * Läuft am echt gerenderten Bauteil über die baseURL gegen den Dev-Server
 * DIESES Arbeitsordners (playwright.config.ts + assert-own-dev-server.ts).
 */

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

/**
 * Ein Wisch aus echten Zeiger-Ereignissen. Aufgesetzt wird auf dem Element, das
 * an der Stelle wirklich liegt — der Wisch muss von überall aus der Fläche
 * aufsteigen, nicht nur von einem eigens gesetzten Test-Haken.
 */
async function wisch(
  page: Page,
  opts: { dx: number; dy?: number; at?: { x: number; y: number }; zeigerArt?: 'touch' | 'pen' | 'mouse' },
): Promise<void> {
  await page.evaluate(
    ({ dx, dy, at, zeigerArt }) => {
      const x0 = at ? at.x : window.innerWidth / 2;
      const y0 = at ? at.y : window.innerHeight * 0.7;
      const ziel = document.elementFromPoint(x0, y0);
      if (!ziel) throw new Error(`Kein Element bei ${x0}/${y0}`);
      const init = (x: number, y: number, buttons: number) => ({
        bubbles: true,
        cancelable: true,
        composed: true,
        pointerId: 1,
        pointerType: zeigerArt ?? 'touch',
        isPrimary: true,
        clientX: x,
        clientY: y,
        buttons,
      });
      ziel.dispatchEvent(new PointerEvent('pointerdown', init(x0, y0, 1)));
      const schritte = 8;
      for (let i = 1; i <= schritte; i++) {
        window.dispatchEvent(
          new PointerEvent('pointermove', init(x0 + (dx * i) / schritte, y0 + ((dy ?? 0) * i) / schritte, 1)),
        );
      }
      window.dispatchEvent(new PointerEvent('pointerup', init(x0 + dx, y0 + (dy ?? 0), 0)));
    },
    { dx: opts.dx, dy: opts.dy, at: opts.at, zeigerArt: opts.zeigerArt },
  );
}

/** Die Datums-Beschriftung zwischen den beiden Pfeilen der Kopfleiste. */
async function datumsText(page: Page): Promise<string> {
  return (
    await page.getByRole('button', { name: ZURUECK }).evaluate((el) => el.nextElementSibling?.textContent?.trim() ?? '')
  );
}

/** Ein Wisch muss dasselbe Datum erzeugen wie der Pfeil daneben. */
async function pfeilUndWischGleich(page: Page): Promise<void> {
  const start = await datumsText(page);
  expect(start, 'keine Datums-Beschriftung im Kopf gefunden').not.toBe('');

  await page.getByRole('button', { name: VOR }).click();
  const nachPfeilVor = await datumsText(page);
  expect(nachPfeilVor, 'der Pfeil selbst blättert nicht').not.toBe(start);
  await page.getByRole('button', { name: ZURUECK }).click();
  expect(await datumsText(page)).toBe(start);

  // Wisch nach LINKS holt das Nächste herein (Leserichtung links-nach-rechts).
  await wisch(page, { dx: -140 });
  expect(await datumsText(page), 'Wisch nach links blättert nicht wie der Vor-Pfeil').toBe(nachPfeilVor);

  await wisch(page, { dx: 140 });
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
  await wisch(page, { dx: -140 });
  expect(await datumsText(page), 'ein Schritt im Alltag ist nicht genau ein Tag').toMatch(
    new RegExp(`\\b${morgen.getDate()}\\.`),
  );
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
  const start = await datumsText(page);

  // Langdruck auf die Pille (250 ms), dann waagerecht weiterziehen: das ist ein
  // ZUG (5.35), kein Wisch. Beide Gesten kommen mit demselben Finger und legen
  // denselben Weg zurück — der Zug hat Vorrang, die Ansicht darf nicht blättern.
  const mitte = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.evaluate(async ({ x, y }) => {
    const ziel = document.elementFromPoint(x, y)!;
    const init = (cx: number, cy: number, buttons: number) => ({
      bubbles: true, cancelable: true, composed: true,
      pointerId: 1, pointerType: 'touch', isPrimary: true,
      clientX: cx, clientY: cy, buttons,
    });
    ziel.dispatchEvent(new PointerEvent('pointerdown', init(x, y, 1)));
    await new Promise((r) => setTimeout(r, 350)); // Langdruck reift aus
    for (let i = 1; i <= 8; i++) {
      window.dispatchEvent(new PointerEvent('pointermove', init(x - (140 * i) / 8, y, 1)));
    }
  }, mitte);

  // Der Zug läuft wirklich — die gezogene Pille blasst ab (`isDragging`).
  // Ohne diese Prüfung könnte der Test auch grün sein, weil der Zug GAR NICHT
  // angesprungen ist, und dann prüft er den heiklen Fall gar nicht.
  await expect(pille).toHaveCSS('opacity', '0.4');

  await page.evaluate(({ x, y }) => {
    window.dispatchEvent(new PointerEvent('pointerup', {
      bubbles: true, cancelable: true, composed: true,
      pointerId: 1, pointerType: 'touch', isPrimary: true,
      clientX: x - 140, clientY: y, buttons: 0,
    }));
  }, mitte);

  expect(await datumsText(page), 'ein Termin-Zug hat die Ansicht weitergeblättert').toBe(start);

  // Und der Wisch daneben tut es weiterhin — der Zug hat ihn nicht dauerhaft
  // stillgelegt.
  await wisch(page, { dx: -140 });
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

test('Baustein: was ein Wisch ist — und was keiner', async ({ page }) => {
  await mount(page, 'mountProbe');
  const log = page.getByTestId('wisch-log');

  await wisch(page, { dx: -140, at: { x: 400, y: 150 } });
  await expect(log).toHaveText('vor');

  await wisch(page, { dx: 140, at: { x: 400, y: 150 } });
  await expect(log).toHaveText('vor,zurueck');

  // Zu kurz — unter dem Mindest-Weg passiert nichts.
  await wisch(page, { dx: -40, at: { x: 400, y: 150 } });
  await expect(log).toHaveText('vor,zurueck');

  // Zu steil — das wollte scrollen.
  await wisch(page, { dx: -140, dy: 200, at: { x: 400, y: 150 } });
  await expect(log).toHaveText('vor,zurueck');

  // Die Maus zieht Text auf, nicht Seiten um.
  await wisch(page, { dx: -140, at: { x: 400, y: 150 }, zeigerArt: 'mouse' });
  await expect(log).toHaveText('vor,zurueck');

  // Der Stift zählt wie der Finger.
  await wisch(page, { dx: -140, at: { x: 400, y: 150 }, zeigerArt: 'pen' });
  await expect(log).toHaveText('vor,zurueck,vor');
});

test('Baustein: Eingabefeld und Quer-Roller behalten ihr Streichen', async ({ page }) => {
  await mount(page, 'mountProbe');
  const log = page.getByTestId('wisch-log');

  // Quer über ein Textfeld ziehen wählt Text aus — das schlägt das Blättern.
  const feld = (await page.getByTestId('wisch-feld').boundingBox())!;
  await wisch(page, { dx: -140, at: { x: feld.x + feld.width - 20, y: feld.y + feld.height / 2 } });
  await expect(log).toHaveText('');

  // Ein Streifen, der selbst quer rollt, rollt — er blättert nicht zusätzlich.
  const streifen = (await page.getByTestId('wisch-streifen').boundingBox())!;
  await wisch(page, { dx: -140, at: { x: streifen.x + streifen.width - 20, y: streifen.y + streifen.height / 2 } });
  await expect(log).toHaveText('');

  // Daneben, auf der freien Fläche, wischt es weiterhin.
  const frei = (await page.getByTestId('wisch-flaeche').boundingBox())!;
  await wisch(page, { dx: -140, at: { x: frei.x + frei.width / 2, y: frei.y + frei.height / 2 } });
  await expect(log).toHaveText('vor');
});

test('Baustein: ein laufender Zug hat Vorrang', async ({ page }) => {
  await mount(page, 'mountProbe', { blocked: true });
  await wisch(page, { dx: -140, at: { x: 400, y: 150 } });
  await expect(page.getByTestId('wisch-log')).toHaveText('');
});

test('Baustein: in RTL dreht sich die Bedeutung mit', async ({ page }) => {
  await mount(page, 'mountProbe', { rtl: true });
  const log = page.getByTestId('wisch-log');
  await wisch(page, { dx: -140, at: { x: 400, y: 150 } });
  await expect(log).toHaveText('zurueck');
  await wisch(page, { dx: 140, at: { x: 400, y: 150 } });
  await expect(log).toHaveText('zurueck,vor');
});
