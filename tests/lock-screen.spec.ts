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
 *     abgelichtet: falsche PIN, gescheiterte Biometrie, und beide Ausgänge der
 *     Wiederherstellung. Ein Text, den kein Test auf den Schirm bringt, ist für
 *     die Deutsch-Suche unsichtbar — und ausgerechnet diese Meldungen liest der
 *     Ausgesperrte.
 *   - die Wiederherstellung fragt KEINEN Server mehr (1077) und sperrt gegen den
 *     Wert dieses Geräts auf — Beschriftung und Wahrheits-Zeile sagen, welcher
 *     das ist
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
 * Dev-Server, aber die App bootet NICHT. Der Grund ist ein zweiter Schreiber im
 * selben Speicher (Aufgabe 1016): gegen `page.goto('/')` lief die Startkette der
 * App mit, und die legt ohne Konto still eines an (`App.tsx` →
 * `createIdentity("")`, Aufgabe 19) — samt Konto-Anker. Gemessen: der
 * Mount-Helfer räumte `aregoland_identity` weg, rund 160 ms später schrieb die
 * Startkette ein frisches hinein. Genau daran hängen die Fälle, die einen
 * BESTIMMTEN Speicher-Zustand brauchen (kein Anker, eigenes Geheimnis): Ein
 * Aufräumen VOR dem Rendern kann das nicht halten, solange nebenher eine App
 * läuft, die schreibt; ohne App-Boot gibt es keinen Schreiber mehr. Muster wie
 * call-overlay-ui.spec.ts.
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

function locale(code: string) {
  return JSON.parse(
    fs.readFileSync(path.resolve(import.meta.dirname, `../src/i18n/locales/${code}.json`), 'utf8'),
  ) as {
    appLock: Record<string, string>;
    settings: Record<string, string>;
    lockEmergency: Record<string, string>;
  };
}

const de = locale('de');
const en = locale('en');

/** Muss zum `ANCHOR` des Mount-Helfers passen (dort gesetzt, hier eingetippt). */
const ANCHOR = 'a'.repeat(64);

/** Ein gültig geformtes Entsperr-Geheimnis (24 Zeichen aus dem Alphabet). */
const SECRET = 'ABCD2345EFGH6789JKLM2345';

/**
 * Was in `en` wirklich auf dem Schirm steht. Fehlt ein Text dort noch — neue
 * Texte entstehen bewusst nur auf Deutsch —, setzt der Bau-Schritt
 * `locale-complete.ts` den deutschen Wortlaut ins englische Bündel. Genau das
 * macht diese Hilfe nach: der Test misst dann den Rückstand statt daran zu
 * scheitern, und er bleibt grün, sobald der Wartungs-Loop übersetzt.
 */
function enShown(section: 'appLock' | 'settings', key: string): string {
  return en[section][key] ?? de[section][key];
}

/**
 * Die literalen Bruchstücke der deutschen appLock-Texte, ohne die
 * `{{…}}`-Platzhalter. Aus der Sprachdatei abgeleitet statt von Hand gelistet:
 * so deckt der Test auch Schlüssel ab, die erst später dazukommen.
 *
 * Nur Schlüssel, die es auch in `en.json` GIBT: neue Texte entstehen bewusst nur
 * auf Deutsch, die 26 anderen Sprachen zieht der Wartungs-Loop nach, und bis
 * dahin setzt der Bau-Schritt `locale-complete.ts` den deutschen Wortlaut ins
 * englische Bündel. Dieser Rückstand ist gewollt — er ist NICHT der Fehler, um
 * den es hier geht (fest im Code verdrahtetes Deutsch). Zählte man ihn mit,
 * schlüge der Test bei jedem neuen Text an und man gewöhnte sich das Rot ab.
 */
function germanFragments(): string[] {
  const found = new Set<string>();
  for (const [key, value] of Object.entries(de.appLock)) {
    if (!(key in en.appLock)) continue;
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
  opts: { language: string; pin?: boolean; biometric?: boolean; secret?: string; anchor?: boolean },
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
async function openRecovery(page: Page, language: 'de' | 'en' = 'en'): Promise<void> {
  const texts = language === 'de' ? de : en;
  await page.locator(`${HOST} button`, { hasText: texts.appLock.lockedOut }).click();
  await page.waitForSelector(`${HOST} input`, { state: 'visible' });
}

/** Wiederherstellung öffnen, Wert eintragen und abschicken. */
async function submitRecovery(
  page: Page,
  value: string,
  language: 'de' | 'en' = 'en',
): Promise<void> {
  const texts = language === 'de' ? de : en;
  await openRecovery(page, language);
  await page.locator(`${HOST} input`).fill(value);
  await page.locator(`${HOST} button`, { hasText: texts.appLock.recoverySubmit }).click();
}

/** Ist die Sperre gefallen? Fragt den Mount-Helfer, nicht die Optik. */
async function wasUnlocked(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const m: typeof import('./lock-screen.mount') = await import('/tests/lock-screen.mount.ts');
    return m.wasUnlocked();
  });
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
    expect(text).toContain('Remove app lock');
    expect(text).toContain('Back to lock screen');
    // Ein Gerät ohne eigenes Entsperr-Geheimnis verlangt (und benennt) noch den
    // Konto-Anker — den Wert also, den auch der Server kennt.
    expect(text).toContain(enShown('settings', 'accountLockedHashLabel'));
    expectNoGerman(text);
  });

  test('der falsche Wert meldet sich, der richtige öffnet — auf Englisch', async ({ page }) => {
    await mount(page, { language: 'en', pin: true });

    await submitRecovery(page, 'passt-nicht');
    await expect(page.locator(`${HOST} [role="alert"]`)).toHaveText(
      enShown('settings', 'unlockMismatch'),
    );
    expect(await wasUnlocked(page)).toBe(false);
    expectNoGerman(await shownText(page));

    // Derselbe Bildschirm, jetzt mit dem richtigen Wert.
    await page.locator(`${HOST} input`).fill(ANCHOR);
    await page.locator(`${HOST} button`, { hasText: en.appLock.recoverySubmit }).click();
    await expect.poll(() => wasUnlocked(page)).toBe(true);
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

/**
 * Die Wiederherstellung sperrt LOKAL auf (Aufgabe 1077).
 *
 * Warum es diese Fälle gibt: Bis 1077 ging der eingetippte Wert an den Server
 * (`POST /eudi/recover`), und dessen ANTWORT entschied, ob die Sperre fällt.
 * Damit hing die letzte Tür der App an einem Server-Ja statt an einem Nachweis —
 * eine erfundene `found:true`-Antwort machte sie auf (S10), und den öffnenden
 * Wert kannte der Server ohnehin (S7). Von außen ist dieser Unterschied
 * UNSICHTBAR: beide Wege enden in der offenen App. Fällt die Trennung still
 * zurück, sieht es niemand — außer hier.
 *
 * Läuft auf Deutsch: geprüft wird Verhalten, nicht Übersetzung, und die Texte um
 * das Entsperr-Geheimnis herum gibt es (wie überall) zuerst nur auf Deutsch.
 */
test.describe('Sperr-Bildschirm — lokal aufsperren', () => {
  test('fragt keinen Server — auch nicht bei falscher Eingabe', async ({ page }) => {
    const calls: string[] = [];
    // Zusehen statt abfangen: `page.route` müsste jeden Modul-Abruf des
    // Dev-Servers durchreichen. Breit gefasst — nicht nur der frühere Pfad,
    // sondern jeder Konto-Ausgang: ein Rückfall über einen anders benannten
    // Endpunkt wäre derselbe Fehler.
    page.on('request', (req) => {
      if (/^\/(eudi|identity|whoami|account)\b/.test(new URL(req.url()).pathname)) {
        calls.push(req.url());
      }
    });

    await mount(page, { language: 'de', pin: true });
    await submitRecovery(page, 'passt-nicht', 'de');
    await expect(page.locator(`${HOST} [role="alert"]`)).toHaveText(de.settings.unlockMismatch);

    await page.locator(`${HOST} input`).fill(ANCHOR);
    await page.locator(`${HOST} button`, { hasText: de.appLock.recoverySubmit }).click();
    await expect.poll(() => wasUnlocked(page)).toBe(true);

    expect(calls, `Die Sperre hat den Server gefragt: ${calls.join(' | ')}`).toEqual([]);
  });

  test('das eigene Geheimnis öffnet, der Konto-Anker nicht mehr', async ({ page }) => {
    // Der Kern der Trennung: sobald ein eigenes Geheimnis da ist, macht der Wert,
    // den der Server kennt, hier nichts mehr auf.
    await mount(page, { language: 'de', pin: true, secret: SECRET });

    await submitRecovery(page, ANCHOR, 'de');
    await expect(page.locator(`${HOST} [role="alert"]`)).toHaveText(de.settings.unlockMismatch);
    expect(await wasUnlocked(page)).toBe(false);

    await page.locator(`${HOST} input`).fill(SECRET);
    await page.locator(`${HOST} button`, { hasText: de.appLock.recoverySubmit }).click();
    await expect.poll(() => wasUnlocked(page)).toBe(true);
  });

  test('ohne eigenes Geheimnis öffnet der Konto-Anker weiter (Übergang)', async ({ page }) => {
    // Harte Bedingung aus 1061a: durch das Update darf sich niemand aussperren.
    await mount(page, { language: 'de', pin: true });

    await submitRecovery(page, ANCHOR, 'de');
    await expect.poll(() => wasUnlocked(page)).toBe(true);
  });

  test('das Feld benennt den Wert, der wirklich verlangt wird', async ({ page }) => {
    // Sonst tippt der Mensch brav den falschen ab — und am Sperr-Bildschirm hat
    // er keinen zweiten Weg.
    await mount(page, { language: 'de', pin: true });
    await openRecovery(page, 'de');
    await expect(page.locator(`${HOST} label[for="app-lock-recovery-input"]`)).toHaveText(de.settings.accountLockedHashLabel);

    await mount(page, { language: 'de', pin: true, secret: SECRET });
    await openRecovery(page, 'de');
    await expect(page.locator(`${HOST} label[for="app-lock-recovery-input"]`)).toHaveText(de.settings.unlockSecretLabel);
  });

  test('sagt die Wahrheit über sich selbst', async ({ page }) => {
    // Der starke Satz („wir können hier nicht aufsperren") darf nur dort stehen,
    // wo er stimmt. Auf einem Gerät am Konto-Anker kennt der Server den
    // öffnenden Wert — dort steht die ehrliche Fassung (S7).
    await mount(page, { language: 'de', pin: true, secret: SECRET });
    await openRecovery(page, 'de');
    let text = await shownText(page);
    expect(text).toContain(de.settings.unlockTruthOwn);
    expect(text).not.toContain(de.settings.unlockTruthLegacy);

    await mount(page, { language: 'de', pin: true });
    await openRecovery(page, 'de');
    text = await shownText(page);
    expect(text).toContain(de.settings.unlockTruthLegacy);
    expect(text).not.toContain(de.settings.unlockTruthOwn);
  });

  test('ohne öffnenden Wert steht die dritte Fassung', async ({ page }) => {
    // 1261: Die Auswahl hing nur an der HALBEN Bedingung — an
    // `isUnlockOnLegacyAnchor()`. Ohne eigenes Geheimnis ist die wahr, auch wenn
    // gar kein Anker mehr da ist; dort stand dann „sperrt noch mit deinem
    // EUDI-Hash auf" und „sobald du wieder drin bist" — über einer Meldung, die
    // seit 1195 genau das Gegenteil sagt. Beides falsch (S7).
    await mount(page, { language: 'de', pin: true, anchor: false });
    await openRecovery(page, 'de');
    const text = await shownText(page);
    expect(text).toContain(de.settings.unlockTruthNone);
    expect(text).not.toContain(de.settings.unlockTruthLegacy);
    expect(text).not.toContain(de.settings.unlockTruthOwn);
  });

  test('die dritte Fassung verspricht keine Rückkehr', async ({ page }) => {
    // Der obere Test hängt nur am Schlüssel und ließe jeden Inhalt durchgehen —
    // auch wieder einen, der eine Rückkehr in Aussicht stellt. Hier steht der
    // Mensch aber womöglich endgültig draußen; ein „sobald du wieder drin bist"
    // wäre dieselbe Lüge in neuen Worten. Den Weg hinaus nennt die Meldung am
    // Feld (1195), nicht diese Zeile — sonst steht er zweimal da.
    const line = de.settings.unlockTruthNone;
    expect(line).not.toContain('wieder drin');
    expect(line).not.toContain('EUDI');
    expect(line).not.toContain('neu einrichten');
    // Und sie bleibt kürzer als die Fassung, die sie ersetzt: der Platz über dem
    // Feld ist knapp, und darunter hängt der Notfall-Knopf (R3).
    expect(line.length).toBeLessThan(de.settings.unlockTruthLegacy.length);
  });

  test('liegt gar kein öffnender Wert, sagt der Bildschirm das', async ({ page }) => {
    // Sackgasse statt Endlosschleife: „stimmt nicht, versuch's nochmal" wäre hier
    // eine Lüge — es KANN keine Eingabe passen.
    await mount(page, { language: 'de', pin: true, anchor: false });

    await submitRecovery(page, ANCHOR, 'de');
    await expect(page.locator(`${HOST} [role="alert"]`)).toHaveText(de.settings.accountLockedNoHash);
    expect(await wasUnlocked(page)).toBe(false);
  });

  test('die Sackgasse nennt den einen Weg, der noch offen steht', async ({ page }) => {
    // P14 (1195): Ein „geht nicht" ohne Ausweg ist keine Antwort. Von einem
    // Sperrbildschirm aus bleibt genau ein Weg, und der gehört dem Menschen
    // ohnehin — die App-Daten im Betriebssystem löschen und neu einrichten. Ein
    // KNOPF dafür kommt bewusst nicht in die Sperre (Aras 1131s: „Das können wir
    // nicht verhindern und sollten auch nicht"); der Satz ist eine Auskunft.
    // Der obere Test hängt nur am Schlüssel und ließe eine Rückkehr zum bloßen
    // „hier passt nichts" durchgehen — deshalb prüft dieser den Inhalt.
    const message = de.settings.accountLockedNoHash;
    expect(message).toContain('löschen');
    expect(message).toContain('neu einrichten');
    // Und er verspricht dabei nichts, was er nicht hält (S7): weg ist nur, was
    // auf diesem Gerät liegt.
    expect(message).toContain('bleiben');

    // Derselbe Zustand steht in der geöffneten App (Geräte-Seite, Zwischen-
    // speicher leeren) vor einem ANDEREN Ausweg — dort kann der Mensch sich ein
    // Entsperr-Geheimnis anlegen und ist durch. Darum zwei Texte; wer sie wieder
    // zusammenlegt, schickt einen von beiden auf den falschen Weg.
    expect(de.settings.deviceSelfRemoveNoValue).not.toBe(message);
    expect(de.settings.deviceSelfRemoveNoValue).not.toContain('neu einrichten');

    // Und die Sperre gibt dabei weiterhin nichts frei.
    await mount(page, { language: 'de', pin: true, anchor: false });
    await submitRecovery(page, ANCHOR, 'de');
    expect(await wasUnlocked(page)).toBe(false);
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
 * Wiederherstellung und Notfall-Hilfe —, denn alle drei decken die ganze App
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

  test('Wiederherstellung: der Tabulator kommt nicht hinter die Sperre', async ({ page }) => {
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
