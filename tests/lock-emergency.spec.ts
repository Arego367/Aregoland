import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Notfall-Hilfe aus der PIN-Sperre und dem Sicherheits-Gate heraus
 * (0 App Module.md 0.27).
 *
 * Warum es diesen Test gibt: Der Weg ist reine Information — Nummern und Links
 * aus den acht Kategorien, deren Nummern niemand auswendig kennt. Genau darum
 * fällt sein Ausfall NICHT auf: er rettet niemanden, also beschwert sich auch
 * niemand, wenn er ins Leere führt. Am Sperrbildschirm mit Hash-Eingabe war
 * genau das monatelang der Fall, und ein Test auf „wurde ausgelöst" war dabei
 * grün. Was hier steht, muss also die SICHTBARKEIT messen, sonst misst es
 * nichts.
 *
 * Geprüft wird an beiden Bildschirmen:
 *   - der Weg ist da und zeigt die Anlaufstellen wirklich SICHTBAR — nicht nur
 *     „ein Ereignis wurde gefeuert". Genau das war vorher grün, während der
 *     Nutzer nichts sah: der Hilfe-Bildschirm wurde hinter der Sperre gezeichnet
 *   - die Liste erscheint IN derselben Überlagerung, auf derselben Ebene
 *   - die Sperre gibt dabei nichts frei (`onUnlock` bleibt ungerufen)
 *   - zurück führt ein sichtbarer Knopf auf genau die Ansicht von vorher
 *   - der Weg trägt OHNE Netz — nach dem Mounten wird jede weitere Anfrage
 *     abgeschnitten; was dann noch erscheint, lag schon im Bündel
 *   - Screenreader-Namen und Tap-Ziele ab 44×44 px an jeder Anlaufstelle (EAA)
 *
 * Beide Ansichten des `LockScreen` sind dabei: Ziffern-Pad und die
 * EUDI-Wiederherstellung. Die Info-Fläche steht in jeder Ansicht gleich, und
 * jede Ansicht kann sie einzeln verlieren — darum wird jede einzeln gemessen.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

const HOST = '#lock-emergency-host';
const DIALOG = `${HOST} [role="dialog"]`;

/**
 * Leere Seite auf dem Vite-Origin: die Modul-Importe gehen an den echten
 * Dev-Server, aber die App bootet NICHT — sonst legte ihre Startkette nebenher
 * ein Konto an und schriebe in denselben Speicher (Muster + Begründung in
 * `lock-screen.spec.ts`).
 */
const BLANK = '/e2e-lock-emergency-blank';

/** React-Refresh-Vorspann, den die leere Seite sonst nicht bekommt (Vite-Doku). */
const REACT_PREAMBLE = `
  <script type="module">
    import RefreshRuntime from "/@react-refresh"
    RefreshRuntime.injectIntoGlobalHook(window)
    window.$RefreshReg$ = () => {}
    window.$RefreshSig$ = () => (type) => type
    window.__vite_plugin_react_preamble_installed__ = true
  </script>
`;

const blankRouted = new WeakSet<Page>();

const de = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, '../src/i18n/locales/de.json'), 'utf8'),
) as { settings: Record<string, string>; lockEmergency: Record<string, string>; appLock: Record<string, string> };

async function mount(page: Page, which: 'lock' | 'gate'): Promise<void> {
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
  await page.evaluate(async (w) => {
    let m: typeof import('./lock-emergency.mount');
    try {
      m = await import('/tests/lock-emergency.mount.ts');
    } catch (e) {
      // Gegen einen Dev-Server aus einem FREMDEN Arbeitsordner schützt
      // tests/assert-own-dev-server.ts (globalSetup). Dieser Zweig bleibt als
      // lokales Netz: fehlt der Mount-Helfer, liefert der SPA-Fallback
      // index.html mit HTTP 200, und der Import platzt erst beim Auswerten.
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    if (w === 'lock') await m.mountLockScreen();
    else await m.mountSecurityGate();
  }, which);
  await page.waitForSelector(`${HOST} button`, { state: 'visible' });
}

function emergencyButton(page: Page) {
  return page.locator(`${HOST} button`, { hasText: de.settings.accountLockedEmergencyBtn });
}

/** Hat die Sperre etwas freigegeben? `onUnlock` ist der einzige Weg dorthin. */
async function unlocked(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const m = await import('/tests/lock-emergency.mount.ts');
    return m.wasUnlocked();
  });
}

/** Die Anlaufstellen stehen wirklich auf dem Schirm — Nummern, nicht nur Kopf. */
async function expectContactsVisible(page: Page): Promise<void> {
  await expect(page.locator(DIALOG).getByText(de.lockEmergency.title)).toBeVisible();
  await expect(page.locator(DIALOG).getByRole('link', { name: /110/ }).first()).toBeVisible();
  await expect(page.locator(DIALOG).getByRole('link', { name: /112/ }).first()).toBeVisible();
}

test.describe('PIN-Sperre — Notfall-Hilfe', () => {
  test('vom Ziffern-Pad aus, und die Sperre gibt nichts frei', async ({ page }) => {
    await mount(page, 'lock');
    await expect(page.getByText(de.appLock.title)).toBeVisible();

    await emergencyButton(page).click();
    await expectContactsVisible(page);
    // Das Ziffern-Pad ist weg — die Liste steht an seiner Stelle, nicht dahinter.
    await expect(page.getByText(de.appLock.title)).toHaveCount(0);
    expect(await unlocked(page), 'Der Notfall-Weg hat die Sperre geöffnet').toBe(false);

    // Der Fokus wandert mit: ohne das fiele er auf `document.body`, weil der
    // Knopf mit dem Inhalts-Tausch aus dem DOM verschwindet.
    expect(await page.evaluate(() => document.activeElement?.id ?? '')).toBe('lock-emergency-title');

    await page.getByRole('button', { name: de.lockEmergency.back }).click();
    await expect(page.getByText(de.appLock.title)).toBeVisible();
    expect(await unlocked(page)).toBe(false);
  });

  test('auch aus der EUDI-Wiederherstellung heraus', async ({ page }) => {
    await mount(page, 'lock');
    await page.getByRole('button', { name: de.appLock.lockedOut }).click();
    await expect(page.getByText(de.appLock.recoveryTitle)).toBeVisible();

    await emergencyButton(page).click();
    await expectContactsVisible(page);

    // Zurück führt auf die Wiederherstellung, aus der geöffnet wurde — nicht
    // aufs Ziffern-Pad und nicht in die App.
    await page.getByRole('button', { name: de.lockEmergency.back }).click();
    await expect(page.getByText(de.appLock.recoveryTitle)).toBeVisible();
    expect(await unlocked(page)).toBe(false);
  });
});

test.describe('Sicherheits-Gate — Notfall-Hilfe', () => {
  test('der Weg steht auch dort, wo es nichts aufzusperren gibt', async ({ page }) => {
    await mount(page, 'gate');
    await expect(emergencyButton(page)).toBeVisible();

    await emergencyButton(page).click();
    await expectContactsVisible(page);

    await page.getByRole('button', { name: de.lockEmergency.back }).click();
    await expect(page.getByText('Warte auf Verbindung…')).toBeVisible();
  });

  test('und trägt ohne Netz — das ist der ganze Punkt', async ({ page }) => {
    // Das Gate sperrt zu, WEIL keine Verbindung besteht. Ein nachzuladendes
    // Stück wäre hier ein Fehlschlag statt einer Hotline. Ab jetzt geht keine
    // Anfrage mehr raus; was noch erscheint, lag schon im Bündel.
    await mount(page, 'gate');
    await page.route('**/*', (route) => route.abort());

    await emergencyButton(page).click();
    await expectContactsVisible(page);
  });

  test('EAA: Namen und Tap-Ziele an jeder Anlaufstelle', async ({ page }) => {
    await mount(page, 'gate');
    await emergencyButton(page).click();
    await expectContactsVisible(page);

    const controls = await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (!el) throw new Error(`Nicht gemountet: ${sel}`);
      return [...el.querySelectorAll('a, button')].map((n) => {
        const r = n.getBoundingClientRect();
        return {
          name: (n.getAttribute('aria-label') ?? n.textContent ?? '').trim(),
          w: Math.round(r.width),
          h: Math.round(r.height),
        };
      });
    }, HOST);

    // Acht Kategorien mit über 20 Anlaufstellen, dazu der Rückweg.
    expect(controls.length).toBeGreaterThanOrEqual(20);
    for (const c of controls) {
      expect(c.name, `Bedien-Element ohne Screenreader-Namen: ${JSON.stringify(c)}`).not.toBe('');
      expect(c.w, `Tap-Ziel zu schmal: ${JSON.stringify(c)}`).toBeGreaterThanOrEqual(44);
      expect(c.h, `Tap-Ziel zu flach: ${JSON.stringify(c)}`).toBeGreaterThanOrEqual(44);
    }
  });
});
