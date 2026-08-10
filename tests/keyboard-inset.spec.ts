import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Bildschirm-Tastatur verdeckt das Eingabefeld (Aufgabe 1043a).
 *
 * Warum es diesen Test gibt: Die App-Schale ist an die *Layout*-Fläche genagelt
 * (`app-lock.css`), und jedes Blatt ist `position: fixed` — ebenfalls an der
 * Layout-Fläche. Die Bildschirm-Tastatur verkleinert die aber nicht, sie legt
 * sich darüber. Also blieb das Blatt am unteren Rand stehen: hinter der Tastatur.
 * Aras' Befund beim Momente-Teilen — „ich sehe nicht, was ich eintippe".
 *
 * Nachstellen lässt sich das nur über die sichtbare Fläche: Playwright hat keine
 * Bildschirm-Tastatur. Darum wird `window.visualViewport` VOR dem Start der App
 * durch eine steuerbare Nachbildung ersetzt (`addInitScript`) — der echte
 * `keyboard-inset.ts` hängt sich beim App-Start an sie, und ab da misst der Test
 * den echten Baustein, das echte CSS und die echten Blätter.
 *
 * Geprüft wird:
 *   - Tastatur auf → das Blatt endet ÜBER ihr, das Schreibfeld ist sichtbar
 *   - die App-Schale (Chat-Eingabe, klebende Leisten) schrumpft mit
 *   - die zentrierte Karte rückt in die sichtbare Fläche statt darunter
 *   - Tastatur zu → alles steht wieder wie vorher (kein Rest-Versatz)
 *   - Pinch-Zoom ist KEINE Tastatur (EAA/WCAG 1.4.4 — Zoomen bleibt erlaubt)
 *   - die ein-/ausfahrende Adresszeile des Browsers ist KEINE Tastatur
 *   - ohne Schreib-Fokus passiert nichts
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

/** Handy-Format — dort tritt der Fehler auf. */
const PHONE = { width: 390, height: 780 };
/** Höhe der nachgestellten Tastatur. */
const KEYBOARD = 320;

const SHEET = '.keyboard-inset-test-sheet';
const FIELD = '#keyboard-inset-test-field';

/**
 * Ersetzt `window.visualViewport` durch eine steuerbare Nachbildung und legt
 * `window.__kb` daneben. Muss VOR jedem Seiten-Skript laufen: `initKeyboardInset`
 * greift sich die Fläche beim App-Start und hört ab da nur noch auf sie.
 */
async function installFakeViewport(page: Page): Promise<void> {
  await page.addInitScript(() => {
    type Listener = () => void;
    const listeners: Listener[] = [];
    const fake = {
      get width() { return window.innerWidth; },
      height: window.innerHeight,
      offsetTop: 0,
      offsetLeft: 0,
      pageTop: 0,
      pageLeft: 0,
      scale: 1,
      addEventListener: (_type: string, fn: Listener) => { listeners.push(fn); },
      removeEventListener: (_type: string, fn: Listener) => {
        const i = listeners.indexOf(fn);
        if (i >= 0) listeners.splice(i, 1);
      },
    };
    // Die echte Fläche ist ein Getter am Window — eine eigene Eigenschaft
    // darüberzulegen verdeckt sie für allen Code, der sie danach liest.
    Object.defineProperty(window, 'visualViewport', { value: fake, configurable: true });

    const fire = () => { for (const fn of [...listeners]) fn(); };
    (window as unknown as { __kb: unknown }).__kb = {
      /**
       * Hat sich `keyboard-inset.ts` schon angehängt? Der Dev-Server übersetzt
       * beim ersten Aufruf den halben Modul-Baum; bis die App läuft, vergehen
       * mehrere Sekunden. Ohne diesen Halt liefe der Test gegen eine Seite, in
       * der noch niemand zuhört — und wäre grün, obwohl er nichts gemessen hat.
       */
      ready: () => listeners.length > 0,
      /** Tastatur auf: die sichtbare Fläche wird unten kürzer. */
      open: (px: number) => { fake.height = window.innerHeight - px; fake.scale = 1; fire(); },
      /**
       * Android schiebt das Bild hoch statt das Fenster zu verkleinern
       * (`adjustPan`): die sichtbare Fläche ist um die Tastatur kürzer UND sitzt
       * um `panPx` tiefer in der Layout-Fläche. Verdeckt bleibt der Rest.
       */
      pan: (px: number, panPx: number) => {
        fake.height = window.innerHeight - px;
        fake.offsetTop = panPx;
        fire();
      },
      /** Tastatur zu. */
      close: () => { fake.height = window.innerHeight; fake.offsetTop = 0; fire(); },
      /** Pinch-Zoom: kleinere Fläche, aber unten ist nichts verdeckt. */
      zoom: (scale: number, px: number) => { fake.scale = scale; fake.height = window.innerHeight - px; fire(); },
    };
  });
}

/** Seite laden und warten, bis der echte Baustein an der Fläche hängt. */
async function open(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(
    () => (window as unknown as { __kb: { ready: () => boolean } }).__kb.ready(),
    undefined,
    { timeout: 60_000 },
  );
}

async function mount(page: Page, kind: 'adaptive' | 'bottom' | 'centered'): Promise<void> {
  await open(page);
  await page.evaluate(async (k) => {
    const m = await import('/tests/keyboard-inset.mount.ts');
    await m.mountSheet(k as 'adaptive');
  }, kind);
  await page.locator(SHEET).waitFor();
}

/** Steuert die nachgestellte Tastatur und wartet, bis die Messung durch ist. */
async function keyboard(page: Page, action: 'open' | 'close' | 'pan' | 'zoom', ...args: number[]): Promise<void> {
  await page.evaluate(([a, x, y]) => {
    const kb = (window as unknown as { __kb: Record<string, (...n: number[]) => void> }).__kb;
    kb[a as string](x as number, y as number);
  }, [action, args[0] ?? 0, args[1] ?? 0] as unknown[]);
  // Gemessen wird im nächsten Bild-Rahmen, danach folgt noch das Nachrollen.
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
}

/**
 * Die Lage des Blattes — erst wenn sie steht.
 *
 * Die Blätter tragen `duration-300` für ihre Einblendung. Weil `transition-property`
 * unangetastet auf `all` steht, gleitet damit auch der neue `bottom`-Wert über
 * 300 ms an seinen Platz (sieht gut aus: das Blatt fährt mit der Tastatur hoch).
 * Wer sofort misst, liest die Zwischenstufe — genau der Fehler, gegen den
 * `stableBoundingBox` gebaut wurde.
 */
async function sheetBox(page: Page) {
  return stableBoundingBox(page.locator(SHEET));
}

/** Der gesetzte Wert von `--kb-inset` in px (0, wenn keiner gesetzt ist). */
async function inset(page: Page): Promise<number> {
  return page.evaluate(() =>
    parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--kb-inset')) || 0,
  );
}

test.use({ viewport: PHONE });

test.describe('Bildschirm-Tastatur verdeckt kein Eingabefeld (1043a)', () => {
  test.beforeEach(async ({ page }) => {
    await installFakeViewport(page);
  });

  test('Blatt endet über der Tastatur, Schreibfeld bleibt sichtbar', async ({ page }) => {
    await mount(page, 'adaptive');

    const before = await sheetBox(page);
    // Ohne Tastatur klebt das Blatt am unteren Bildschirmrand — Ausgangslage.
    expect(Math.round(before.y + before.height)).toBe(PHONE.height);

    await page.locator(FIELD).focus();
    await keyboard(page, 'open', KEYBOARD);

    expect(await inset(page)).toBe(KEYBOARD);

    const after = await sheetBox(page);
    const visibleBottom = PHONE.height - KEYBOARD;
    // Das ist der Kern: die Unterkante des Blattes liegt jetzt auf der Oberkante
    // der Tastatur, nicht mehr darunter.
    expect(Math.round(after.y + after.height)).toBe(visibleBottom);
    // Und es ragt oben nicht aus dem Bild — die Deckelung hat mitgerechnet.
    expect(after.y).toBeGreaterThanOrEqual(0);

    // Das Schreibfeld selbst steht vollständig im sichtbaren Streifen.
    const field = await stableBoundingBox(page.locator(FIELD));
    expect(field.y).toBeGreaterThanOrEqual(0);
    expect(field.y + field.height).toBeLessThanOrEqual(visibleBottom);
  });

  test('Tastatur zu — das Blatt steht wieder ganz unten', async ({ page }) => {
    await mount(page, 'adaptive');
    await page.locator(FIELD).focus();
    await keyboard(page, 'open', KEYBOARD);
    expect(await inset(page)).toBe(KEYBOARD);

    await keyboard(page, 'close');
    expect(await inset(page)).toBe(0);

    const box = await sheetBox(page);
    expect(Math.round(box.y + box.height)).toBe(PHONE.height);
  });

  test('Bottom-Sheet und zentrierte Karte rechnen genauso mit', async ({ page }) => {
    await mount(page, 'bottom');
    await page.locator(FIELD).focus();
    await keyboard(page, 'open', KEYBOARD);
    const sheet = await sheetBox(page);
    expect(Math.round(sheet.y + sheet.height)).toBe(PHONE.height - KEYBOARD);

    await mount(page, 'centered');
    await page.locator(FIELD).focus();
    await keyboard(page, 'open', KEYBOARD);
    const card = await sheetBox(page);
    // Die Karte sitzt vollständig im sichtbaren Streifen — vorher stand sie in
    // der Mitte des GANZEN Bildschirms und lag damit halb unter der Tastatur.
    expect(card.y).toBeGreaterThanOrEqual(0);
    expect(card.y + card.height).toBeLessThanOrEqual(PHONE.height - KEYBOARD);
  });

  test('App-Schale schrumpft mit (Chat-Eingabe, klebende Leisten)', async ({ page }) => {
    await open(page);
    // Ein Schreibfeld direkt in der Seite — die Schale hängt nicht am Blatt.
    await page.evaluate(() => {
      const input = document.createElement('input');
      input.id = 'shell-field';
      document.body.appendChild(input);
      input.focus();
    });
    const full = await page.evaluate(() => document.body.getBoundingClientRect().height);
    expect(Math.round(full)).toBe(PHONE.height);

    await keyboard(page, 'open', KEYBOARD);
    const shrunk = await page.evaluate(() => document.body.getBoundingClientRect().height);
    expect(Math.round(shrunk)).toBe(PHONE.height - KEYBOARD);
  });

  test('`inset-visible` endet an der Tastatur — die geteilte Klasse selbst', async ({ page }) => {
    await open(page);
    // Die Klasse tragen sieben Vollbild-Flächen (FullScreenDialog, die vier
    // Kalender-Overlays, Willkommen, Kontakt hinzufügen, Sperr-Bildschirm …).
    // Sie sind `position: fixed` und hängen damit NICHT am Body — das
    // Schrumpfen der Schale hilft ihnen nicht, sie brauchen die Klasse.
    await page.evaluate(() => {
      const box = document.createElement('div');
      box.id = 'inset-visible-probe';
      box.className = 'inset-visible';
      const field = document.createElement('input');
      box.appendChild(field);
      document.body.appendChild(box);
      field.focus();
    });
    await keyboard(page, 'open', KEYBOARD);

    const probe = await page.locator('#inset-visible-probe').boundingBox();
    expect(Math.round(probe!.y + probe!.height)).toBe(PHONE.height - KEYBOARD);
  });

  test('Android schiebt das Bild hoch statt zu verkleinern — zählt trotzdem', async ({ page }) => {
    await mount(page, 'adaptive');
    await page.locator(FIELD).focus();
    // Tastatur 320 hoch, Bild um 120 hochgeschoben → 200 bleiben verdeckt. Wer
    // den Versatz nicht mitrechnet, käme hier auf 320 und schöbe das Blatt um
    // 120 px zu weit nach oben.
    const PAN = 120;
    await keyboard(page, 'pan', KEYBOARD, PAN);
    expect(await inset(page)).toBe(KEYBOARD - PAN);
  });

  test('Pinch-Zoom ist keine Tastatur', async ({ page }) => {
    await mount(page, 'adaptive');
    await page.locator(FIELD).focus();
    // Zoomen verkleinert die sichtbare Fläche genauso — verdeckt aber nichts.
    await keyboard(page, 'zoom', 2, KEYBOARD);
    expect(await inset(page)).toBe(0);

    const box = await sheetBox(page);
    expect(Math.round(box.y + box.height)).toBe(PHONE.height);
  });

  test('Adresszeile des Browsers ist keine Tastatur', async ({ page }) => {
    await mount(page, 'adaptive');
    await page.locator(FIELD).focus();
    // ~56–100 px: die ein-/ausfahrende Browser-Leiste. Unter der Untergrenze.
    await keyboard(page, 'open', 90);
    expect(await inset(page)).toBe(0);
  });

  test('ohne Schreib-Fokus passiert nichts', async ({ page }) => {
    await mount(page, 'adaptive');
    // Ein Blatt stellt beim Öffnen das erste Bedienelement scharf — hier das
    // Schreibfeld. Fokus wieder wegnehmen, sonst prüft der Test das Gegenteil.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await keyboard(page, 'close');
    // Kein Feld angetippt → keine Tastatur, egal was die Fläche meldet.
    await keyboard(page, 'open', KEYBOARD);
    expect(await inset(page)).toBe(0);
  });
});
