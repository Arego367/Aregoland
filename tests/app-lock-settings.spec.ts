import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Die App-Sperre-EINSTELLUNGEN (2 Mein Konto Modul.md 2.8) am echt gerenderten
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
 *   - die Fehler-Texte und Toasts werden wirklich AUSGELÖST, nicht nur der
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
const TOASTS = '#app-lock-toast-host';
// Der PIN-Dialog hängt an einem Radix-Portal und landet damit an `document.body`
// — NICHT im Host. Er wird darum über seine Rolle gegriffen.
const DIALOG = '[role="dialog"]';

const de = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, '../src/i18n/locales/de.json'), 'utf8'),
) as { appLock: Record<string, string>; common: Record<string, string> };

/**
 * Die literalen Bruchstücke der deutschen Texte dieser Seite, ohne die
 * `{{…}}`-Platzhalter. Aus der Sprachdatei abgeleitet statt von Hand gelistet:
 * so deckt der Test auch Schlüssel ab, die erst später dazukommen.
 */
function germanFragments(): string[] {
  const values = [
    ...Object.values(de.appLock),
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
    // Zugeklappte Karten geben nur ihren Titel her — der Inhalt kommt aus der
    // offenen Karte. Die Auto-Sperre ist die inhaltsreichste (Schalter, Feld,
    // Einheiten-Pillen), darum steht sie hier offen.
    await mount(page, {
      language: 'de',
      open: 'appLockAuto',
      pin: true,
      auto: { idleEnabled: true },
    });
    const text = await shownText(page);

    // Titel — alle drei Karten, auch die zugeklappten.
    expect(text).toContain('Biometrie');
    expect(text).toContain('Automatische Sperre');

    // Inhalt der offenen Karte.
    expect(text).toContain('Nach Inaktivität sperren');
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

    expect(text).toContain('Biometrics');
    expect(text).toContain('Touch ID, Face ID, Windows Hello or Android biometrics.');
    expect(text).toContain('Lock app with biometrics');
    expectNoGerman(text);
  });

  test('PIN-Karte spricht Englisch — Mindestlänge interpoliert', async ({ page }) => {
    await mount(page, { language: 'en', open: 'appLockPin' });
    const text = await shownText(page);

    // Plural-Form mit eingesetzter Ziffer (PIN_MIN_DIGITS = 4).
    expect(text).toContain('At least 4 digits.');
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

    expect(text).toContain('Automatic lock');
    expect(text).toContain('Lock after inactivity');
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
    await expect(toggle(page, 'Lock after inactivity')).toBeDisabled();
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
    expect(text).toContain('At least 4 digits. You will need this PIN when starting the app.');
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
    await expect(page.locator(`${DIALOG} [role="alert"]`)).toHaveText(
      'PIN needs at least 4 digits (numbers only).',
    );
    expectNoGerman(await shownText(page, DIALOG));

    // 2. Beide Eingaben verschieden.
    await fillPin(page, '1234', '5678');
    await expect(page.locator(`${DIALOG} [role="alert"]`)).toHaveText('The two PINs do not match.');
    expectNoGerman(await shownText(page, DIALOG));

    // 3. Speichern scheitert (Speicher gesperrt/voll).
    await mount(page, { language: 'en', open: 'appLockPin', pinSaveFails: true });
    await openPinDialog(page);
    await fillPin(page, '1234', '1234');
    await expect(page.locator(`${DIALOG} [role="alert"]`)).toHaveText('PIN could not be saved.');
    expectNoGerman(await shownText(page, DIALOG));
  });

  test('die vier Bestätigungs-Toasts sprechen Englisch', async ({ page }) => {
    // Biometrie AN — die Attrappe liefert einen Nachweis.
    await mount(page, { language: 'en', open: 'appLockBio', outcome: 'ok' });
    await toggle(page, 'Lock app with biometrics').click();
    await expect(page.locator(TOASTS)).toContainText('Biometrics turned on.');
    expectNoGerman(await shownText(page, TOASTS));

    // Biometrie AUS.
    await mount(page, { language: 'en', open: 'appLockBio', biometric: true });
    await toggle(page, 'Lock app with biometrics').click();
    await expect(page.locator(TOASTS)).toContainText('Biometrics turned off.');
    expectNoGerman(await shownText(page, TOASTS));

    // PIN AN — über den Dialog.
    await mount(page, { language: 'en', open: 'appLockPin' });
    await openPinDialog(page);
    await fillPin(page, '1234', '1234');
    await expect(page.locator(TOASTS)).toContainText('PIN turned on.');
    expectNoGerman(await shownText(page, TOASTS));

    // PIN AUS.
    await mount(page, { language: 'en', open: 'appLockPin', pin: true });
    await toggle(page, 'Lock app with PIN').click();
    await expect(page.locator(TOASTS)).toContainText('PIN turned off.');
    expectNoGerman(await shownText(page, TOASTS));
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
    // 3 Karten-Köpfe + 2 Auto-Schalter + Zahlenfeld + 3 Einheiten-Pillen.
    expectAccessible(await controls(page), 9);
  });

  test('PIN-Dialog: jedes Bedien-Element hat Namen und Tap-Ziel ab 44×44', async ({ page }) => {
    await mount(page, { language: 'en', open: 'appLockPin' });
    await openPinDialog(page);
    // Zwei PIN-Felder + „Cancel" + „Save".
    expectAccessible(await controls(page, DIALOG), 4);
  });
});
