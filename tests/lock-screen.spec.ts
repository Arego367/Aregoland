import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Der Sperr-Bildschirm (2 Mein Konto Modul.md 2.8.3/2.8.4) am echt gerenderten
 * `LockScreen`.
 *
 * Warum es diesen Test gibt: Der Bildschirm trug seine Texte fest verdrahtet auf
 * Deutsch im Code — wer die App auf Englisch stellte, stand am Tor vor deutschem
 * Text, und zwar genau da, wo er ohne Verstehen nicht weiterkommt („Ich komme
 * nicht mehr rein" ist der Rettungsweg bei vergessener PIN). Fest verdrahtete
 * Strings fallen beim Lesen nicht auf; hier fallen sie durch.
 *
 * Geprüft wird:
 *   - `de` zeigt die deutschen Texte             (sonst misst der Test nichts)
 *   - `en` zeigt die englischen Texte, und KEIN deutsches Bruchstück bleibt
 *     stehen — auch nicht in aria-Label oder Platzhalter
 *   - beide Ansichten (Sperre + Wiederherstellung) und beide Faktoren
 *   - die Fehler-Texte werden wirklich AUSGELÖST, nicht nur der Ruhezustand
 *     abgelichtet: falsche PIN, gescheiterte Biometrie, und alle drei Ausgänge
 *     der Wiederherstellung. Ein Text, den kein Test auf den Schirm bringt, ist
 *     für die Deutsch-Suche unsichtbar — und ausgerechnet diese Meldungen liest
 *     der Ausgesperrte.
 *   - jedes Bedien-Element trägt einen Screenreader-Namen        → WCAG 4.1.2
 *   - Tap-Ziele mindestens 44×44 px                              → EAA
 *   - der Tabulator kommt in KEINER der drei Ansichten hinter die Sperre → R5,
 *     und weil eine durchtabbare Sperre keine ist (Aufgabe 1036)
 *
 * Grenze der Deutsch-Suche: `germanFragments()` kennt nur Deutsch, das in
 * `de.json` steht. Sie schlägt an, wenn ein übersetzter Text wieder fest
 * verdrahtet wird (der Rückfall, um den es hier geht) — einen NEUEN, nie
 * übersetzten deutschen String kann sie nicht kennen. Dagegen stehen die
 * `toContain`-Zusicherungen auf den englischen Texten.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

const HOST = '#lock-host';

/**
 * Leere Seite auf dem Vite-Origin: die Modul-Importe gehen an den echten
 * Dev-Server, aber die App bootet NICHT. Genau daran hing der Fall „kein lokales
 * Konto" (Aufgabe 1016): gegen `page.goto('/')` lief die Startkette der App mit,
 * und die legt ohne Konto still eines an (`App.tsx` → `createIdentity("")`,
 * Aufgabe 19). Gemessen: der Mount-Helfer räumte `aregoland_identity` weg, rund
 * 160 ms später schrieb die Startkette ein frisches hinein — beim Absenden fand
 * `recoverAppLockByEudiHash()` also doch ein Konto und antwortete `wrong_account`
 * statt `error`. Ein Aufräumen VOR dem Rendern kann das nicht halten, solange
 * nebenher eine App läuft, die schreibt; ohne App-Boot gibt es keinen Schreiber
 * mehr. Muster wie call-overlay-ui.spec.ts.
 */
const BLANK = '/e2e-lock-screen-blank';

/**
 * React-Refresh-Vorspann, den @vitejs/plugin-react sonst in die index.html
 * einhängt. Ohne ihn bricht der erste JSX-Import mit „can't detect preamble" —
 * die leere Seite bekommt ihn nicht von allein. Wortlaut aus der Vite-Doku.
 */
const REACT_PREAMBLE = `
  <script type="module">
    import RefreshRuntime from "/@react-refresh"
    RefreshRuntime.injectIntoGlobalHook(window)
    window.$RefreshReg$ = () => {}
    window.$RefreshSig$ = () => (type) => type
    window.__vite_plugin_react_preamble_installed__ = true
  </script>
`;

/** Die leere Seite je Page nur einmal eintragen — `mount()` läuft mehrfach pro Test. */
const blankRouted = new WeakSet<Page>();

const de = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, '../src/i18n/locales/de.json'), 'utf8'),
) as {
  appLock: Record<string, string>;
  settings: Record<string, string>;
  lockEmergency: Record<string, string>;
};

/**
 * Die literalen Bruchstücke der deutschen appLock-Texte, ohne die
 * `{{…}}`-Platzhalter. Aus der Sprachdatei abgeleitet statt von Hand gelistet:
 * so deckt der Test auch Schlüssel ab, die erst später dazukommen.
 */
function germanFragments(): string[] {
  const found = new Set<string>();
  for (const value of Object.values(de.appLock)) {
    for (const piece of value.split(/{{\w+}}/)) {
      const fragment = piece.trim();
      // Kurze Reste („, ", ".") sind keine Wörter und träfen sonst überall.
      if (fragment.length > 4) found.add(fragment);
    }
  }
  return [...found];
}

async function mount(
  page: Page,
  opts: { language: string; pin?: boolean; biometric?: boolean; identity?: boolean },
): Promise<void> {
  if (!blankRouted.has(page)) {
    await page.route(`**${BLANK}`, (r) =>
      r.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html><head>${REACT_PREAMBLE}</head><body></body></html>`,
      }),
    );
    blankRouted.add(page);
  }
  await page.goto(BLANK);
  await page.evaluate(async (o) => {
    let m: typeof import('./lock-screen.mount');
    try {
      m = await import('/tests/lock-screen.mount.ts');
    } catch (e) {
      // Gegen einen Dev-Server aus einem FREMDEN Arbeitsordner schützt
      // tests/assert-own-dev-server.ts (globalSetup). Dieser Zweig bleibt als
      // lokales Netz: fehlt der Mount-Helfer, liefert der SPA-Fallback
      // index.html mit HTTP 200, und der Import platzt erst beim Auswerten.
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    await m.mountLockScreen(o);
  }, opts);
  await page.waitForSelector(`${HOST} button`, { state: 'visible' });
}

/** Alles, was der Sperr-Bildschirm an Text ausgibt — sichtbar wie vorgelesen. */
async function shownText(page: Page): Promise<string> {
  return page.evaluate((host) => {
    const root = document.querySelector(host);
    if (!root) throw new Error('Sperr-Bildschirm nicht gemountet');
    const parts = [root.textContent ?? ''];
    for (const attr of ['aria-label', 'placeholder', 'title']) {
      root.querySelectorAll(`[${attr}]`).forEach((el) => parts.push(el.getAttribute(attr) ?? ''));
    }
    return parts.join('\n');
  }, HOST);
}

/** Vom Sperr-Bildschirm in die Wiederherstellungs-Ansicht wechseln. */
async function openRecovery(page: Page): Promise<void> {
  await page.locator(`${HOST} button`, { hasText: "I can't get in" }).click();
  await page.waitForSelector(`${HOST} input`, { state: 'visible' });
}

/** Wiederherstellung öffnen, Nachweis eintragen und abschicken. */
async function submitRecovery(page: Page, hash: string): Promise<void> {
  await openRecovery(page);
  await page.locator(`${HOST} input`).fill(hash);
  await page.locator(`${HOST} button`, { hasText: 'Remove app lock' }).click();
}

/** Kein deutsches Bruchstück darf in der englischen Ansicht stehen bleiben. */
function expectNoGerman(text: string): void {
  const leftovers = germanFragments().filter((f) => text.includes(f));
  expect(leftovers, `Deutscher Rest auf dem englischen Sperr-Bildschirm: ${leftovers.join(' | ')}`).toEqual([]);
}

test.describe('Sperr-Bildschirm — Übersetzung', () => {
  test('zeigt auf Deutsch die deutschen Texte', async ({ page }) => {
    await mount(page, { language: 'de', pin: true });
    const text = await shownText(page);

    expect(text).toContain('App gesperrt');
    expect(text).toContain('Bestätige dich, um Aregoland zu öffnen.');
    expect(text).toContain('Entsperren');
    expect(text).toContain('Letzte Ziffer löschen');
    expect(text).toContain('Ich komme nicht mehr rein');
  });

  test('zeigt auf Englisch die englischen Texte — ohne deutschen Rest', async ({ page }) => {
    await mount(page, { language: 'en', pin: true });
    const text = await shownText(page);

    expect(text).toContain('App locked');
    expect(text).toContain("Confirm it's you to open Aregoland.");
    expect(text).toContain('Unlock');
    expect(text).toContain('Delete last digit');
    expect(text).toContain("I can't get in");
    expectNoGerman(text);
  });

  test('Ziffern-Pad und PIN-Anzeige sprechen Englisch', async ({ page }) => {
    await mount(page, { language: 'en', pin: true });

    // aria-Label der Ziffern-Knöpfe (interpoliert: „Digit {{digit}}").
    await expect(page.locator(`${HOST} button[aria-label="Digit 7"]`)).toBeVisible();
    await expect(page.locator(`${HOST} button[aria-label="Digit 0"]`)).toBeVisible();

    // Die PIN-Punkte melden ihren Stand vorlesbar — mit Plural-Form.
    await expect(page.locator(`${HOST} [role="status"]`)).toHaveAttribute(
      'aria-label',
      'PIN entry, 0 digits entered',
    );
    await page.locator(`${HOST} button[aria-label="Digit 7"]`).click();
    await expect(page.locator(`${HOST} [role="status"]`)).toHaveAttribute(
      'aria-label',
      'PIN entry, 1 digit entered',
    );

    expectNoGerman(await shownText(page));
  });

  test('falsche PIN meldet sich auf Englisch', async ({ page }) => {
    await mount(page, { language: 'en', pin: true });

    // Der hinterlegte PIN-Hash ist eine Attrappe — jede Eingabe ist „falsch".
    for (const d of ['1', '2', '3', '4']) {
      await page.locator(`${HOST} button[aria-label="Digit ${d}"]`).click();
    }
    await page.locator(`${HOST} button`, { hasText: /^Unlock$/ }).click();

    await expect(page.locator(`${HOST} [role="alert"]`)).toHaveText('Wrong PIN.');
    expectNoGerman(await shownText(page));
  });

  test('Wiederherstellungs-Ansicht spricht Englisch', async ({ page }) => {
    await mount(page, { language: 'en', pin: true });
    await openRecovery(page);

    const text = await shownText(page);
    expect(text).toContain('Reset app lock');
    expect(text).toContain('EUDI proof');
    expect(text).toContain('Remove app lock');
    expect(text).toContain('Back to lock screen');
    expect(await page.locator(`${HOST} input`).getAttribute('placeholder')).toBe('Enter EUDI hash…');
    expectNoGerman(text);
  });

  test('„Wird geprüft" meldet sich auf Englisch, solange die Prüfung läuft', async ({ page }) => {
    // Antwort anhalten, bis der Zwischenstand abgelesen ist — sonst ist der
    // Knopf schon wieder zurückgesprungen, wenn der Test hinsieht.
    let release = () => {};
    const held = new Promise<void>((r) => { release = r; });
    await page.route('**/eudi/recover', async (route) => {
      await held;
      await route.fulfill({ json: { found: false } });
    });

    await mount(page, { language: 'en', pin: true, identity: true });
    await submitRecovery(page, 'irgendein-hash');

    await expect(page.locator(`${HOST} button`, { hasText: 'Checking…' })).toBeVisible();
    expectNoGerman(await shownText(page));
    release();
  });

  test('die drei Ausgänge der Wiederherstellung melden sich auf Englisch', async ({ page }) => {
    // 1. Nachweis nirgends registriert.
    await page.route('**/eudi/recover', (route) => route.fulfill({ json: { found: false } }));
    await mount(page, { language: 'en', pin: true, identity: true });
    await submitRecovery(page, 'unbekannter-hash');
    await expect(page.locator(`${HOST} [role="alert"]`)).toHaveText(
      'This proof is not registered. Please check your entry.',
    );
    expectNoGerman(await shownText(page));

    // 2. Nachweis gehört zu einem fremden Konto.
    await page.unroute('**/eudi/recover');
    await page.route('**/eudi/recover', (route) =>
      route.fulfill({ json: { found: true, device_id: 'fremdes-geraet', linked_identities: [] } }),
    );
    await mount(page, { language: 'en', pin: true, identity: true });
    await submitRecovery(page, 'fremder-hash');
    await expect(page.locator(`${HOST} [role="alert"]`)).toHaveText(
      'This proof belongs to a different account.',
    );
    expectNoGerman(await shownText(page));

    // 3. Kein lokales Konto → die Wiederherstellung steigt hart aus.
    //
    // Die Antwort-Attrappe aus Fall 2 bleibt bewusst stehen: der Server sagt hier
    // also weiter „Nachweis gehört zu Gerät X". Dass trotzdem `error` erwartet
    // wird, ist genau der Punkt — ohne lokales Konto steigt
    // `recoverAppLockByEudiHash()` aus, BEVOR es überhaupt vergleicht. Wer die
    // Attrappe hier entfernt, macht den Fall wertlos: die Anfrage liefe dann ins
    // Leere, der `catch` würde ebenfalls `error` melden, und der Test wäre grün,
    // ohne den Zweig „kein Konto" je berührt zu haben.
    await mount(page, { language: 'en', pin: true, identity: false });
    await submitRecovery(page, 'egal-welcher-hash');
    await expect(page.locator(`${HOST} [role="alert"]`)).toHaveText('Recovery failed. Please try again.');
    expectNoGerman(await shownText(page));
  });

  test('Biometrie-Knopf und sein Fehler sprechen Englisch', async ({ page }) => {
    // Die Attrappe im Mount-Helfer lässt den Auto-Versuch sofort scheitern.
    await mount(page, { language: 'en', pin: true, biometric: true });

    const text = await shownText(page);
    expect(text).toContain('Unlock with biometrics');
    expect(text).toContain('or enter PIN');
    await expect(page.locator(`${HOST} [role="alert"]`)).toHaveText('Biometrics could not be confirmed.');
    expectNoGerman(await shownText(page));
  });
});

interface Control {
  name: string;
  tag: string;
  w: number;
  h: number;
}

/** Name und Tap-Ziel jedes Bedien-Elements der aktuellen Ansicht. */
async function controls(page: Page): Promise<Control[]> {
  return page.evaluate((host) => {
    const root = document.querySelector(host);
    if (!root) throw new Error('Sperr-Bildschirm nicht gemountet');
    return [...root.querySelectorAll('button, input')].map((el) => {
      const r = el.getBoundingClientRect();
      // Das Eingabefeld trägt seinen Namen über das verknüpfte <label>.
      const labelled = el.id ? root.querySelector(`label[for="${el.id}"]`) : null;
      return {
        name: (el.getAttribute('aria-label') ?? labelled?.textContent ?? el.textContent ?? '').trim(),
        tag: el.tagName.toLowerCase(),
        w: Math.round(r.width),
        h: Math.round(r.height),
      };
    });
  }, HOST);
}

function expectAccessible(found: Control[], atLeast: number): void {
  // Untergrenze: ohne sie wäre „alle haben einen Namen" auf einer leeren Seite
  // trivial erfüllt.
  expect(found.length).toBeGreaterThanOrEqual(atLeast);
  for (const c of found) {
    expect(c.name, `Bedien-Element ohne Screenreader-Namen: ${JSON.stringify(c)}`).not.toBe('');
    expect(c.w, `Tap-Ziel zu schmal: ${JSON.stringify(c)}`).toBeGreaterThanOrEqual(44);
    expect(c.h, `Tap-Ziel zu flach: ${JSON.stringify(c)}`).toBeGreaterThanOrEqual(44);
  }
}

test.describe('Sperr-Bildschirm — EAA', () => {
  test('Sperre: jedes Bedien-Element hat Namen und Tap-Ziel ab 44×44', async ({ page }) => {
    await mount(page, { language: 'en', pin: true, biometric: true });
    // Ziffern-Pad (10) + Löschen + Entsperren + Biometrie + Rettungsweg.
    expectAccessible(await controls(page), 14);
  });

  test('Wiederherstellung: jedes Bedien-Element hat Namen und Tap-Ziel ab 44×44', async ({ page }) => {
    await mount(page, { language: 'en', pin: true });
    await openRecovery(page);
    // Nachweis-Feld + „App-Sperre entfernen" + „Zurück zur Sperre".
    expectAccessible(await controls(page), 3);
  });
});

/**
 * Die Fokus-Falle (Aufgabe 1036).
 *
 * Warum es diese Fälle gibt: Das Overlay deckt die App optisch zu — die App
 * darunter bleibt aber im DOM und damit per Tabulator erreichbar. `role="dialog"`
 * und `aria-modal="true"` sagen nur der Sprachausgabe, was sie überspringen soll;
 * den Tabulator halten sie nicht auf. Gemessen lief der Fokus vom Ziffern-Pad
 * geradewegs auf einen Knopf HINTER der Sperre weiter: wer mit der Tastatur
 * arbeitet, bediente damit die App, die die Sperre zuhalten soll. Eine Sperre,
 * die man durchtabben kann, ist keine — und für Tastatur-Nutzer ist der
 * Bildschirm ohne Falle ein Irrgarten (R5).
 *
 * Gemessen wird gegen echte Köder: zwei Knöpfe im DOM, einer VOR und einer HINTER
 * dem Overlay. Ohne die Falle fängt der eine den Tabulator vorwärts, der andere
 * rückwärts ein. Geprüft in allen drei Ansichten — Ziffern-Pad,
 * EUDI-Wiederherstellung und Notfall-Hilfe —, denn alle drei decken die ganze App
 * zu. Schwester-Prüfung am `AccountLockedModal`: `last-contact-eudi.spec.ts`.
 */
const BEHIND_BEFORE = 'e2e-behind-before';
const BEHIND_AFTER = 'e2e-behind-after';
const DIALOG = `${HOST} [role="dialog"]`;

/**
 * Zwei Köder-Knöpfe außerhalb des Overlays — einer vor, einer hinter ihm im DOM.
 * Sie stehen für die App, die unter der Sperre weiterlebt. Erst NACH `mount()`
 * setzen: das `page.goto()` darin räumt den Rumpf leer.
 */
async function putButtonsBehind(page: Page): Promise<void> {
  await page.evaluate(([beforeId, afterId]) => {
    for (const id of [beforeId, afterId]) document.getElementById(id)?.remove();
    const before = document.createElement('button');
    before.id = beforeId;
    before.textContent = 'app-davor';
    document.body.insertBefore(before, document.body.firstChild);
    const after = document.createElement('button');
    after.id = afterId;
    after.textContent = 'app-dahinter';
    document.body.appendChild(after);
  }, [BEHIND_BEFORE, BEHIND_AFTER]);
}

/** Wo der Fokus gerade steht — und ob das noch im Sperr-Dialog ist. */
async function focusNow(page: Page): Promise<{ inside: boolean; who: string }> {
  return page.evaluate((sel) => {
    const dialog = document.querySelector(sel);
    const active = document.activeElement as HTMLElement | null;
    return {
      inside: !!active && !!dialog && dialog.contains(active),
      who:
        active === document.body
          ? 'document.body'
          : `${active?.tagName.toLowerCase() ?? '?'}#${active?.id ?? ''} „${(
              active?.getAttribute('aria-label') ??
              active?.textContent ??
              ''
            )
              .trim()
              .slice(0, 30)}"`,
    };
  }, DIALOG);
}

/**
 * Erst rückwärts, dann einmal ganz herum: der Fokus muss bei JEDEM Schritt im
 * Overlay bleiben. 20 Schritte reichen über den längsten Kreis — das Ziffern-Pad
 * hat 14 Bedien-Elemente.
 *
 * Rückwärts steht ZUERST, und das ist kein Schönheitsfehler: direkt nach dem
 * Öffnen einer Ansicht steht der Fokus ganz vorne (erstes Bedien-Element oder die
 * angesprungene Überschrift der Notfall-Hilfe) — nur von dort aus stößt Shift+Tab
 * an den vorderen Rand. Vorwärts zuerst hätte den Fokus mitten in die Liste
 * geschoben, und in der Notfall-Hilfe mit ihren gut 40 Anlaufstellen wäre danach
 * kein Rand mehr erreichbar gewesen: der Fall wäre grün geblieben, ohne je etwas
 * zu messen (genau so lief er in der ersten Gegenprobe).
 */
async function expectTabStaysInside(page: Page, label: string): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Shift+Tab');
    const at = await focusNow(page);
    expect(at.inside, `Fokus nach ${i + 1}× Shift+Tab außerhalb ${label}: ${at.who}`).toBe(true);
  }
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press('Tab');
    const at = await focusNow(page);
    expect(at.inside, `Fokus nach ${i + 1}× Tab außerhalb ${label}: ${at.who}`).toBe(true);
  }
}

test.describe('Sperr-Bildschirm — Fokus-Falle', () => {
  test('Ziffern-Pad: der Tabulator kommt nicht hinter die Sperre', async ({ page }) => {
    await mount(page, { language: 'de', pin: true });
    await putButtonsBehind(page);

    // Schon beim Mounten holt die Falle den Fokus herein. Ohne sie stünde er auf
    // `document.body`, und der erste Tabulator liefe in die App dahinter.
    const start = await focusNow(page);
    expect(start.inside, `Fokus nach dem Öffnen der Sperre außerhalb: ${start.who}`).toBe(true);

    await expectTabStaysInside(page, 'des Ziffern-Pads');
  });

  test('EUDI-Wiederherstellung: der Tabulator kommt nicht hinter die Sperre', async ({ page }) => {
    await mount(page, { language: 'de', pin: true });
    await putButtonsBehind(page);
    await page.getByRole('button', { name: de.appLock.lockedOut }).click();
    await expect(page.getByText(de.appLock.recoveryTitle)).toBeVisible();

    await expectTabStaysInside(page, 'der Wiederherstellung');
  });

  test('Notfall-Hilfe: der Tabulator kommt nicht hinter die Sperre', async ({ page }) => {
    // Der schärfste Fall: die Liste ersetzt den INHALT des Overlays. Ein Trap,
    // der am ausgetauschten Element hinge, hielte hier gar nichts mehr.
    await mount(page, { language: 'de', pin: true });
    await putButtonsBehind(page);
    await page.getByRole('button', { name: de.settings.accountLockedEmergencyBtn }).click();
    await expect(page.locator(DIALOG).getByText(de.lockEmergency.title)).toBeVisible();

    await expectTabStaysInside(page, 'der offenen Notfall-Hilfe');
  });

  test('Biometrie: der Auto-Versuch lässt den Fokus nicht hinter die Sperre', async ({ page }) => {
    // Beim Mounten läuft der Biometrie-Versuch, und solange er läuft, stehen alle
    // Knöpfe auf `disabled` — ein fokussierter Knopf verliert dabei den Fokus an
    // `document.body`. Die Falle muss ihn beim nächsten Tabulator trotzdem
    // einfangen, sonst reißt genau in diesem Fenster die Sperre auf.
    await mount(page, { language: 'de', pin: true, biometric: true });
    await putButtonsBehind(page);
    // Der Auto-Versuch ist durch, sobald seine Fehlermeldung steht.
    await expect(page.locator(`${HOST} [role="alert"]`)).toBeVisible();

    await expectTabStaysInside(page, 'der Sperre mit Biometrie');
  });
});
