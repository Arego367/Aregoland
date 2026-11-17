import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Die App-Sperre-EINSTELLUNGEN (2 Account Module.md 2.8) am echt gerenderten
 * `AppLockSettingsSections`.
 *
 * Warum es diesen Test gibt: Der Sperr-Bildschirm selbst spricht seit dem
 * Schwester-Test (`lock-screen.spec.ts`) Englisch — die Seite, auf der man die
 * Sperre überhaupt einschaltet, trug ihre Texte aber weiter fest verdrahtet auf
 * Deutsch im Code. Wer die App auf Englisch stellt, richtet die Sperre also
 * blind ein, und wer sie falsch einrichtet, sperrt sich aus. Halbe Übersetzung
 * ist hier besonders unangenehm. Fest verdrahtete Strings fallen beim Lesen
 * nicht auf; hier fallen sie durch.
 *
 * Geprüft wird:
 *   - `de` zeigt die deutschen Texte             (sonst misst der Test nichts)
 *   - `en` zeigt die englischen Texte, und KEIN deutsches Bruchstück bleibt
 *     stehen — auch nicht in aria-Label oder Platzhalter
 *   - alle drei Karten (Biometrie, PIN, Automatische Sperre) und der PIN-Dialog
 *   - die Fehler-Texte werden wirklich AUSGELÖST, nicht nur der
 *     Ruhezustand abgelichtet: PIN zu kurz, PINs ungleich, Speichern gescheitert,
 *     Biometrie abgebrochen/gescheitert/weggebrochen, beide Nicht-verfügbar-
 *     Hinweise. Ein Text, den kein Test auf den Schirm bringt, ist für die
 *     Deutsch-Suche unsichtbar — und genau diese Meldungen liest, wer beim
 *     Einrichten hängenbleibt.
 *   - die Einheiten-Pillen der Auto-Sperre (geteilter `DurationInput`, 0.1.18)
 *   - jedes Bedien-Element trägt einen Screenreader-Namen        → WCAG 4.1.2
 *   - Tap-Ziele mindestens 44×44 px                              → EAA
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

const HOST = '#app-lock-settings-host';
// Der PIN-Dialog hängt per Portal an `document.body` — NICHT im Host. Er wird
// darum über seine Rolle gegriffen.
const DIALOG = '[role="dialog"]';

const de = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, '../src/i18n/locales/de.json'), 'utf8'),
) as { appLock: Record<string, string>; common: Record<string, string> };
const en = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, '../src/i18n/locales/en.json'), 'utf8'),
) as { appLock: Record<string, string>; common: Record<string, string> };

/**
 * New texts come only in German; the translation loop brings the rest. Until
 * then the English page shows the German text — that is the rule, not a rest
 * (4944f). The name a switch carries on the English page is therefore the
 * English text if there is one, else the German.
 */
const shownEn = (key: string): string => en.appLock[key] ?? de.appLock[key];
const IDLE_ROW = 'settingsAutoIdleAfterTimeRow';

/**
 * Die literalen Bruchstücke der deutschen Texte dieser Seite, ohne die
 * `{{…}}`-Platzhalter. Aus der Sprachdatei abgeleitet statt von Hand gelistet:
 * so deckt der Test auch Schlüssel ab, die erst später dazukommen.
 */
function germanFragments(): string[] {
  const values = [
    // Only texts English already has — a not yet translated one stands in
    // German by design (see `shownEn`).
    ...Object.entries(de.appLock)
      .filter(([key]) => key in en.appLock)
      .map(([, value]) => value),
    // Die Einheiten-Pillen der Auto-Sperre kommen aus dem GETEILTEN
    // `DurationInput`-Baustein — seine Beschriftung liegt darum unter `common.*`
    // und nicht unter `appLock.*`. Ohne diese Zeile bliebe „Minuten/Stunden" auf
    // der englischen Seite unbemerkt stehen.
    ...Object.entries(de.common)
      .filter(([key]) => key.startsWith('durationUnit'))
      .map(([, value]) => value),
  ];
  const found = new Set<string>();
  for (const value of values) {
    for (const piece of value.split(/{{\w+}}/)) {
      const fragment = piece.trim();
      // Kurze Reste („PIN", „Tage") sind keine Wörter und träfen sonst überall.
      if (fragment.length > 4) found.add(fragment);
    }
  }
  return [...found];
}

type MountOptions = Parameters<typeof import('./app-lock-settings.mount')['mountAppLockSettings']>[0];

async function mount(page: Page, opts: MountOptions): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (o) => {
    let m: typeof import('./app-lock-settings.mount');
    try {
      m = await import('/tests/app-lock-settings.mount.ts');
    } catch (e) {
      // Gegen einen Dev-Server aus einem FREMDEN Arbeitsordner schützt
      // tests/assert-own-dev-server.ts (globalSetup). Dieser Zweig bleibt als
      // lokales Netz: fehlt der Mount-Helfer, liefert der SPA-Fallback
      // index.html mit HTTP 200, und der Import platzt erst beim Auswerten.
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    await m.mountAppLockSettings(o);
  }, opts);
  await page.waitForSelector(`${HOST} button`, { state: 'visible' });
}

/** Alles, was ein Bereich an Text ausgibt — sichtbar wie vorgelesen. */
async function shownText(page: Page, root = HOST): Promise<string> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`Nicht gemountet: ${sel}`);
    const parts = [el.textContent ?? ''];
    for (const attr of ['aria-label', 'placeholder', 'title']) {
      el.querySelectorAll(`[${attr}]`).forEach((n) => parts.push(n.getAttribute(attr) ?? ''));
    }
    return parts.join('\n');
  }, root);
}

/** Kein deutsches Bruchstück darf in der englischen Ansicht stehen bleiben. */
function expectNoGerman(text: string): void {
  // A not yet translated text stands in German by design — take it out first,
  // else a translated fragment inside it („Zeit ohne Nutzung") would count.
  for (const [key, value] of Object.entries(de.appLock)) {
    if (!(key in en.appLock)) text = text.split(value).join('');
  }
  const leftovers = germanFragments().filter((f) => text.includes(f));
  expect(leftovers, `Deutscher Rest auf der englischen App-Sperre-Seite: ${leftovers.join(' | ')}`).toEqual([]);
}

/** Der Schalter einer Karte (die Karten tragen je genau einen). */
function toggle(page: Page, name: string) {
  return page.locator(`${HOST} button[role="switch"][aria-label="${name}"]`);
}

/**
 * PIN-Schalter antippen und warten, bis der Dialog wirklich STEHT.
 *
 * Nicht nur `state: 'visible'`: der Dialog fährt mit `zoom-in-95` über 200 ms
 * hoch (`CENTER_ANIM` in AppDialog). Mitten in der Animation liefert
 * `getBoundingClientRect()` die skalierte Größe — ein 44-px-Knopf misst dann
 * 44 × 0.95 = 42 px, und die 44×44-Prüfung schlüge fälschlich an.
 */
async function openPinDialog(page: Page, rowName = 'Lock app with PIN'): Promise<void> {
  await toggle(page, rowName).click();
  await page.waitForSelector(DIALOG, { state: 'visible' });
  await page.locator(DIALOG).evaluate(async (el) => {
    await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished));
  });
}

/** PIN-Dialog ausfüllen und speichern. */
async function fillPin(page: Page, first: string, second: string): Promise<void> {
  await page.locator('#pin1').fill(first);
  await page.locator('#pin2').fill(second);
  await page.locator(`${DIALOG} button`, { hasText: /^Save$/ }).click();
}

test.describe('App-Sperre-Einstellungen — Übersetzung', () => {
  test('zeigt auf Deutsch die deutschen Texte', async ({ page }) => {
    // 4944f: one group, every row stands open.
    await mount(page, {
      language: 'de',
      open: 'appLockAuto',
      pin: true,
      auto: { idleEnabled: true },
    });
    const text = await shownText(page);

    // Group head and rows.
    expect(text).toContain('App-Sperre');
    expect(text).toContain('App mit Biometrie sperren');
    expect(text).toContain('App mit PIN sperren');
    expect(text).toContain('Nach Zeit ohne Nutzung sperren');
    expect(text).toContain('Im Hintergrund sofort sperren');
    expect(text).toContain('Zeit ohne Nutzung');

    // Der geteilte DurationInput-Baustein spricht auf Deutsch weiter Deutsch.
    expect(text).toContain('Minuten');
    expect(text).toContain('Stunden');
    expect(text).toContain('Tage');
  });

  test('Biometrie-Karte spricht Englisch — ohne deutschen Rest', async ({ page }) => {
    await mount(page, { language: 'en', open: 'appLockBio' });
    const text = await shownText(page);

    expect(text).toContain('Lock app with biometrics');
    expectNoGerman(text);
  });

  test('PIN-Karte spricht Englisch — Mindestlänge interpoliert', async ({ page }) => {
    await mount(page, { language: 'en', open: 'appLockPin' });
    const text = await shownText(page);

    // 4944f: the intro with the minimum length went; the PIN dialog still
    // names it (test below).
    expect(text).toContain('Lock app with PIN');
    expectNoGerman(text);
  });

  test('Auto-Sperre-Karte spricht Englisch — samt Einheiten-Pillen', async ({ page }) => {
    await mount(page, {
      language: 'en',
      open: 'appLockAuto',
      pin: true,
      auto: { idleEnabled: true },
    });
    const text = await shownText(page);

    expect(text).toContain(shownEn(IDLE_ROW));
    expect(text).toContain('Lock immediately in the background');
    expect(text).toContain('Time without use');

    // Die Pillen kommen aus dem geteilten DurationInput-Baustein.
    expect(text).toContain('Minutes');
    expect(text).toContain('Hours');
    expect(text).toContain('Days');

    // Sein aria-Label setzt sich aus dem Namen des Aufrufers + „unit" zusammen.
    await expect(page.locator(`${HOST} [role="radiogroup"]`)).toHaveAttribute(
      'aria-label',
      'Time without use before locking — unit',
    );
    await expect(page.locator(`${HOST} #autoLockIdle`)).toHaveAttribute(
      'aria-label',
      'Time without use before locking',
    );
    expectNoGerman(text);
  });

  test('ohne aktiven Faktor meldet sich die Auto-Sperre auf Englisch', async ({ page }) => {
    // Weder PIN noch Biometrie → Hinweis + beide Schalter disabled.
    await mount(page, { language: 'en', open: 'appLockAuto' });
    const text = await shownText(page);

    expect(text).toContain('Turn on biometrics or a PIN first');
    await expect(toggle(page, shownEn(IDLE_ROW))).toBeDisabled();
    expectNoGerman(text);
  });

  test('die beiden Nicht-verfügbar-Hinweise sprechen Englisch', async ({ page }) => {
    // 1. Der Browser kennt WebAuthn gar nicht.
    await mount(page, { language: 'en', open: 'appLockBio', webAuthn: false });
    let text = await shownText(page);
    expect(text).toContain('Fingerprint locking is not (yet) available on this device.');
    await expect(toggle(page, 'Lock app with biometrics')).toBeDisabled();
    expectNoGerman(text);

    // 2. WebAuthn ja, aber keine eingebaute Biometrie.
    await mount(page, { language: 'en', open: 'appLockBio', platformAuthenticator: false });
    text = await shownText(page);
    expect(text).toContain('This device has no built-in biometrics.');
    await expect(toggle(page, 'Lock app with biometrics')).toBeDisabled();
    expectNoGerman(text);
  });

  test('die drei Biometrie-Fehler melden sich auf Englisch', async ({ page }) => {
    // 1. Abgebrochen — die Attrappe liefert keinen Nachweis zurück.
    await mount(page, { language: 'en', open: 'appLockBio', outcome: 'cancelled' });
    await toggle(page, 'Lock app with biometrics').click();
    await expect(page.locator(HOST)).toContainText('Cancelled — biometrics stayed off.');
    expectNoGerman(await shownText(page));

    // 2. Irgendein anderer Fehler des Authenticators → generische Meldung.
    await mount(page, { language: 'en', open: 'appLockBio', outcome: 'error' });
    await toggle(page, 'Lock app with biometrics').click();
    await expect(page.locator(HOST)).toContainText('Biometrics could not be set up.');
    expectNoGerman(await shownText(page));

    // 3. Verfügbarkeit bricht zwischen Rendern und Antippen weg — nur so ist der
    //    `biometric_unavailable`-Zweig überhaupt erreichbar (sonst: Schalter aus).
    await mount(page, { language: 'en', open: 'appLockBio', outcome: 'ok' });
    await page.evaluate(async () => {
      const m = await import('/tests/app-lock-settings.mount.ts');
      m.setPlatformAuthenticator(false);
    });
    await toggle(page, 'Lock app with biometrics').click();
    await expect(page.locator(HOST)).toContainText('Your device does not support biometrics for the app lock.');
    expectNoGerman(await shownText(page));
  });

  test('PIN-Dialog spricht Englisch', async ({ page }) => {
    await mount(page, { language: 'en', open: 'appLockPin' });
    await openPinDialog(page);

    const text = await shownText(page, DIALOG);
    expect(text).toContain('Set a PIN');
    expect(text).toContain('At least 6 digits. You will need this PIN when starting the app.');
    expect(text).toContain('Repeat PIN');
    expect(text).toContain('Cancel');
    expect(text).toContain('Save');
    expectNoGerman(text);
  });

  test('die drei PIN-Fehler melden sich auf Englisch', async ({ page }) => {
    // 1. Zu kurz.
    await mount(page, { language: 'en', open: 'appLockPin' });
    await openPinDialog(page);
    await fillPin(page, '12', '12');
    await expect(page.locator(`${DIALOG} [role="alert"]:not(:empty)`)).toHaveText(
      'PIN needs at least 6 digits (numbers only).',
    );
    expectNoGerman(await shownText(page, DIALOG));

    // 2. Beide Eingaben verschieden.
    await fillPin(page, '123456', '567890');
    await expect(page.locator(`${DIALOG} [role="alert"]:not(:empty)`)).toHaveText('The two PINs do not match.');
    expectNoGerman(await shownText(page, DIALOG));

    // 3. Speichern scheitert (Speicher gesperrt/voll).
    await mount(page, { language: 'en', open: 'appLockPin', pinSaveFails: true });
    await openPinDialog(page);
    await fillPin(page, '123456', '123456');
    await expect(page.locator(`${DIALOG} [role="alert"]:not(:empty)`)).toHaveText('PIN could not be saved.');
    expectNoGerman(await shownText(page, DIALOG));
  });
});

/**
 * Hier stand bis 1165f der Gegentest: vier Bestätigungs-Toasts („Biometrics
 * turned on." und die drei anderen), geprüft auf ihr Englisch. Die vier gibt es
 * nicht mehr, und das ist kein Versehen — `0 App Module.md` 0.1.56 sagt, dass der
 * Erfolg einer eigenen Handlung kein Gegenstück braucht: „Gelingt die Aktion,
 * ist der geänderte Zustand die Rückmeldung … der Schalter steht um." Ein Toast
 * ist nur noch für ein Ereignis von woanders da (0.1.20). Die vier i18n-
 * Schlüssel sind mit den Meldungen in allen 27 Sprachen gelöscht.
 *
 * Der Test bleibt darum stehen, nur andersherum — und BEIDE Hälften zählen:
 *   • Der Schalter springt wirklich um. Ohne das hieße „kein Toast" nur, dass
 *     gar nichts passiert ist.
 *   • Und daneben wird nichts eingeblendet. Ohne das käme der Toast beim
 *     nächsten Umbau still zurück, weil ihn niemand mehr vermisst.
 */
test.describe('App-Sperre-Einstellungen — Rückmeldung (0.1.56)', () => {
  const KEIN_TOAST = 'Ein gelungener Schalter blendet nichts ein — der Zustand sagt es selbst (0.1.56)';

  /**
   * Die Abwesenheit wird an der QUELLE geprüft, nicht im Toast-Bereich.
   *
   * Der naheliegende Weg — `expect(page.locator('#app-lock-toast-host'))
   * .toHaveText('')` — ist
   * hier KAPUTT, und zwar lautlos: eine Playwright-Zusicherung wiederholt, bis
   * sie zutrifft, und der Toast blendet sich nach 2,4 s selbst aus. „Der
   * Bereich ist leer" wird also spätestens dann wahr und geht grün durch,
   * obwohl der Toast dastand. Nachgemessen, nicht vermutet: mit einem wieder
   * eingebauten `showAppToast` in `AppLockTab` blieb der Test grün — auch mit
   * vorgeschalteter Wartezeit, denn Warten hilft dem Wiederholen nur beim
   * Verschwinden. Auch `toBeEmpty()` ging aus demselben Grund durch.
   *
   * Der Mount-Helfer hört darum am Toast-Kanal mit (`toastsSeen`) und behält
   * JEDEN Text, der herausging — ausgeblendet oder nicht. Hier steht dann eine
   * einfache, nicht wiederholende Zusicherung darauf.
   *
   * Kein Warten nötig: `showAppToast` läuft synchron im Klick-Handler, und der
   * Aufrufer prüft vorher den umgesprungenen Schalter — der Handler ist zu
   * diesem Zeitpunkt also längst durch.
   */
  async function erwarteKeinToast(page: Page): Promise<void> {
    const gesehen = await page.evaluate(async () => {
      const m = await import('/tests/app-lock-settings.mount.ts');
      return m.toastsSeen();
    });
    expect(gesehen, KEIN_TOAST).toEqual([]);
  }

  test('Biometrie an und aus: der Schalter sagt es, kein Toast', async ({ page }) => {
    // AN — die Attrappe liefert einen Nachweis.
    await mount(page, { language: 'en', open: 'appLockBio', outcome: 'ok' });
    const bioAus = toggle(page, 'Lock app with biometrics');
    await expect(bioAus).toHaveAttribute('aria-checked', 'false');
    await bioAus.click();
    await expect(bioAus).toHaveAttribute('aria-checked', 'true');
    await erwarteKeinToast(page);

    // AUS.
    await mount(page, { language: 'en', open: 'appLockBio', biometric: true });
    const bioAn = toggle(page, 'Lock app with biometrics');
    await expect(bioAn).toHaveAttribute('aria-checked', 'true');
    await bioAn.click();
    await expect(bioAn).toHaveAttribute('aria-checked', 'false');
    await erwarteKeinToast(page);
  });

  test('PIN an und aus: der Schalter sagt es, kein Toast', async ({ page }) => {
    // AN — über den Dialog. Dass er zugeht, ist der Beleg, dass gespeichert ist.
    await mount(page, { language: 'en', open: 'appLockPin' });
    await openPinDialog(page);
    await fillPin(page, '123456', '123456');
    await expect(page.locator(DIALOG)).toHaveCount(0);
    await expect(toggle(page, 'Lock app with PIN')).toHaveAttribute('aria-checked', 'true');
    await erwarteKeinToast(page);

    // AUS.
    await mount(page, { language: 'en', open: 'appLockPin', pin: true });
    const pinAn = toggle(page, 'Lock app with PIN');
    await expect(pinAn).toHaveAttribute('aria-checked', 'true');
    await pinAn.click();
    await expect(pinAn).toHaveAttribute('aria-checked', 'false');
    await erwarteKeinToast(page);
  });
});

interface Control {
  name: string;
  tag: string;
  w: number;
  h: number;
}

/** Name und Tap-Ziel jedes Bedien-Elements eines Bereichs. */
async function controls(page: Page, root = HOST): Promise<Control[]> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`Nicht gemountet: ${sel}`);
    return [...el.querySelectorAll('button, input')].map((n) => {
      const r = n.getBoundingClientRect();
      // Eingabefelder tragen ihren Namen teils über das verknüpfte <label>.
      const labelled = n.id ? document.querySelector(`label[for="${n.id}"]`) : null;
      return {
        name: (n.getAttribute('aria-label') ?? labelled?.textContent ?? n.textContent ?? '').trim(),
        tag: n.tagName.toLowerCase(),
        w: Math.round(r.width),
        h: Math.round(r.height),
      };
    });
  }, root);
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

test.describe('App-Sperre-Einstellungen — EAA', () => {
  test('Karten: jedes Bedien-Element hat Namen und Tap-Ziel ab 44×44', async ({ page }) => {
    await mount(page, {
      language: 'en',
      open: 'appLockAuto',
      pin: true,
      auto: { idleEnabled: true },
    });
    // 4944f: 4 Schalter + Zahlenfeld + 3 Einheiten-Pillen (keine Karten-Köpfe mehr).
    expectAccessible(await controls(page), 8);
  });

  test('PIN-Dialog: jedes Bedien-Element hat Namen und Tap-Ziel ab 44×44', async ({ page }) => {
    await mount(page, { language: 'en', open: 'appLockPin' });
    await openPinDialog(page);
    // Zwei PIN-Felder + „Cancel" + „Save".
    expectAccessible(await controls(page, DIALOG), 4);
  });
});
