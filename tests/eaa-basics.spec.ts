import { test, expect, type Page } from '@playwright/test';

/**
 * EAA-Basics auf Dokument-Ebene.
 *
 * Diese Datei war eine Hand-Sonde: sie importierte kein `expect`, schrieb ihre
 * Messwerte nur per console.log und zeigte fest auf https://dev.aregoland.eu.
 * Die Adresse ist per Basic-Auth dicht, und `page.goto` wirft bei HTTP 401 nicht
 * — die Sonde lief also gruen gegen die nginx-Fehlerseite und sah die App nie.
 * Gruener Haken ohne Pruefung.
 *
 * Geprueft werden jetzt die vier Zusicherungen, die der Quelltext ausdruecklich
 * gibt, bisher aber nichts einklagte:
 *   - index.html (viewport):  kein maximum-scale, kein user-scalable=no  → WCAG 1.4.4
 *   - i18n.ts (applyDocumentLanguage): <html lang> nennt die aktive Sprache,
 *     RTL-Sprachen bekommen dir="rtl"                          → WCAG 3.1.1 + 1.3.2
 *   - theme.css: prefers-reduced-motion UND der Nutzer-Schalter `.reduce-motion`
 *     klemmen jede Bewegung auf ~0                                      → WCAG 2.3.3
 *   - app-weit: jedes Tab-Ziel zeigt einen sichtbaren Fokus-Wechsel     → WCAG 2.4.7
 *
 * Laeuft ueber die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

/** Erste Tab-Ziele der Startseite; real sind es 13, der Rest ist Sicherheitsabstand. */
const MAX_TAB_STOPS = 10;

/**
 * Weniger Tab-Ziele bedeuten: die Seite ist gar nicht hochgekommen. Ohne diese
 * Untergrenze waere "alle Ziele haben einen Fokus-Ring" auf einer leeren Seite
 * trivial erfuellt — der Test koennte nicht mehr durchfallen.
 */
const MIN_TAB_STOPS = 5;

/**
 * Startseite oeffnen und warten, bis sie wirklich steht.
 *
 * Ohne das Warten misst der Lauf ein leeres Dokument: `goto` ist zurueck, sobald
 * das HTML da ist, aber Vite haengt im Dev-Modus die Stylesheets per JS ein und
 * React rendert erst danach. Ein sichtbarer Knopf heisst: Stil und Inhalt stehen.
 */
async function openApp(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForSelector('button', { state: 'visible' });
}

/** Computed-Dauer ("5s", "1e-05s", "10ms") in Millisekunden. */
function toMs(value: string): number {
  const v = value.trim();
  if (v.endsWith('ms')) return parseFloat(v);
  if (v.endsWith('s')) return parseFloat(v) * 1000;
  return parseFloat(v);
}

/**
 * Haengt ein Sonden-Element mit 5 s Eigen-Bewegung in die Seite und liest, was
 * davon uebrig bleibt. Die Klemm-Regeln in theme.css tragen `!important` und
 * stechen den Inline-Stil — bleiben die 5 s stehen, hat keine Regel gegriffen.
 */
async function measureMotion(page: Page): Promise<{ transition: string; animation: string }> {
  return page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.transitionDuration = '5s';
    probe.style.animationDuration = '5s';
    document.body.appendChild(probe);
    const cs = getComputedStyle(probe);
    const measured = { transition: cs.transitionDuration, animation: cs.animationDuration };
    probe.remove();
    return measured;
  });
}

test('Viewport-Meta laesst Pinch-Zoom zu', async ({ page }) => {
  await openApp(page);

  const viewport = await page.locator('meta[name="viewport"]').getAttribute('content');

  expect(viewport, 'meta[name="viewport"] fehlt').toBeTruthy();
  expect(viewport).toContain('width=device-width');
  // WCAG 1.4.4: Zoom bis 200 % muss moeglich bleiben. Beides sperrt ihn auf
  // Mobilgeraeten aus — der Kommentar in index.html verspricht ausdruecklich,
  // dass hier keins von beiden steht.
  expect(viewport, 'maximum-scale sperrt den Zoom aus').not.toMatch(/maximum-scale/i);
  expect(viewport, 'user-scalable=no sperrt den Zoom aus').not.toMatch(
    /user-scalable\s*=\s*(no|0)/i,
  );
});

test('<html> nennt Sprache und Leserichtung', async ({ page }) => {
  await openApp(page);

  // Ohne gespeicherte Wahl faellt resolveInitialLanguage() auf 'de' zurueck —
  // der Browser-Locale spielt keine Rolle, der Wert ist im Test deterministisch.
  //
  // `lang` allein belegt hier wenig: index.html liefert schon statisch
  // <html lang="de">, der Wert steht also auch ohne i18n. Dass ihn wirklich
  // applyDocumentLanguage setzt, zeigt der RTL-Test unten (lang → 'ar').
  // `dir` dagegen setzt nur i18n — ohne den Aufruf bliebe es leer.
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe('de');
  await expect.poll(() => page.evaluate(() => document.documentElement.dir)).toBe('ltr');
});

test('RTL-Sprache dreht die Leserichtung auf rtl', async ({ page }) => {
  // Vor dem Seiten-Skript setzen, damit i18n die Wahl beim Hochfahren schon sieht.
  await page.addInitScript(() => {
    localStorage.setItem('aregoland_language', 'ar');
  });
  await openApp(page);

  // Der Gegentest zum ltr-Fall: er haelt den RTL-Zweig von applyDocumentLanguage
  // am Leben. Faellt dir="rtl" weg, spiegelt das Layout fuer Arabisch nicht.
  await expect.poll(() => page.evaluate(() => document.documentElement.dir)).toBe('rtl');
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe('ar');
});

test('Ohne reduced-motion bleibt Bewegung ungeklemmt', async ({ page }) => {
  await openApp(page);

  const motion = await measureMotion(page);

  // Kontrolle der Messsonde, kein Selbstzweck: sie beweist, dass die Sonde echte
  // Werte sieht. Ohne sie waeren die beiden Klemm-Tests unten auch dann gruen,
  // wenn die Messung generell 0 liefert — und wuerden nichts mehr pruefen.
  expect(toMs(motion.transition)).toBeGreaterThan(1000);
  expect(toMs(motion.animation)).toBeGreaterThan(1000);
});

test('prefers-reduced-motion klemmt jede Bewegung', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openApp(page);

  expect(
    await page.evaluate(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches),
  ).toBe(true);

  const motion = await measureMotion(page);

  // theme.css klemmt auf 0.01 ms — "nahe Null" statt ganz weg, damit
  // `transitionend` weiter feuert. Die Schwelle laesst dem Wert Luft und faengt
  // trotzdem jeden Rueckfall auf eine wahrnehmbare Dauer.
  expect(toMs(motion.transition)).toBeLessThan(1);
  expect(toMs(motion.animation)).toBeLessThan(1);
});

test('Nutzer-Schalter „Animationen aus" klemmt jede Bewegung', async ({ page }) => {
  // Ueber die gespeicherte Einstellung statt die Klasse von Hand zu setzen: so
  // laeuft die ganze Kette mit (Einstellung → applyTheme → Klasse → CSS-Regel).
  // Von Hand gesetzt waere die Klasse ausserdem ein Wettlauf — applyTheme
  // raeumt sie im Mount-Effekt wieder ab, wenn die Einstellung sie nicht deckt
  // (`classList.toggle('reduce-motion', cfg.reduceMotion)` mit Default `false`).
  await page.addInitScript(() => {
    localStorage.setItem('aregoland_theme', JSON.stringify({ reduceMotion: true }));
  });
  await openApp(page);

  await expect
    .poll(() => page.evaluate(() => document.documentElement.classList.contains('reduce-motion')))
    .toBe(true);

  const motion = await measureMotion(page);

  expect(toMs(motion.transition)).toBeLessThan(1);
  expect(toMs(motion.animation)).toBeLessThan(1);
});

test('Jedes Tab-Ziel zeigt einen sichtbaren Fokus-Wechsel', async ({ page }) => {
  await openApp(page);

  // Uebergaenge stilllegen, sonst zieht nach `blur()` der alte Stil noch nach und
  // Knoepfe mit `transition-all` saehen faelschlich ringlos aus. Bewusst per
  // eigenem Style-Tag statt per reduced-motion-Emulation: sonst haengt dieser
  // Test an den Klemm-Regeln aus theme.css und wuerde mit rot, wenn DIE brechen —
  // mit einer Meldung ueber Fokus-Ringe, die auf die falsche Faehrte fuehrt.
  await page.addStyleTag({
    content: '*, *::before, *::after { transition-duration: 0s !important; }',
  });

  const withoutIndicator: string[] = [];
  let checked = 0;

  for (let i = 0; i < MAX_TAB_STOPS; i++) {
    await page.keyboard.press('Tab');

    const stop = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;

      const snapshot = () => {
        const cs = getComputedStyle(el);
        return [
          cs.outlineStyle,
          cs.outlineWidth,
          cs.outlineColor,
          cs.boxShadow,
          cs.borderColor,
          cs.backgroundColor,
        ].join('|');
      };

      // Ein Fokus-Ring ist per Definition ein Unterschied zum unfokussierten
      // Zustand — ein dauerhaft blauer Rahmen zeigt keinen Fokus an. Darum
      // vergleichen statt auf eine bestimmte Ring-Farbe pruefen: das haelt den
      // Test unabhaengig davon, ob der Ring per outline, box-shadow oder
      // Rahmenfarbe kommt.
      const focused = snapshot();
      el.blur();
      const blurred = snapshot();
      el.focus();

      const label =
        el.getAttribute('aria-label') ||
        (el.textContent || '').trim().slice(0, 30) ||
        el.tagName;
      return { label, hasIndicator: focused !== blurred };
    });

    if (!stop) break; // Tab-Kette der Startseite durch
    checked++;
    if (!stop.hasIndicator) withoutIndicator.push(stop.label);
  }

  expect(checked, 'Startseite kam nicht hoch — zu wenige Tab-Ziele').toBeGreaterThanOrEqual(
    MIN_TAB_STOPS,
  );
  // WCAG 2.4.7: Wer per Tastatur navigiert, muss sehen, wo er steht.
  expect(withoutIndicator, 'Tab-Ziele ohne sichtbaren Fokus').toEqual([]);
});
