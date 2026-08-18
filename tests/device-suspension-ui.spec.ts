import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Fern-Stilllegung am Sperr-Bildschirm (Aufgabe 1159).
 *
 * Warum es diesen Test gibt: „Genau eine Tür" ist eine Zusage, die still
 * brechen kann. Alle vier Sperren der App teilen sich EINEN Bildschirm, und drei
 * davon gehen über `verifyUnlockInput()`. Ein `||` zuviel, ein falsch gesetzter
 * `variant`-Zweig — und plötzlich öffnet das Entsperr-Geheimnis (oder gar der
 * Konto-Anker, den der Server im Klartext kennt) auch diese Sperre. Von außen
 * sieht das identisch aus: beide Wege enden im offenen Konto. Aras (1108h):
 * „Solche Entsperrung solle dann nur mit EUDI gehen, das wars dann."
 *
 * Die Gegenrichtung ist genauso wichtig: der Nachweis MUSS aufsperren, und zwar
 * so, wie ein Mensch ihn abschreibt (Groß/klein, Bindestriche). Wer hier nicht
 * hineinkommt, kommt gar nicht mehr hinein — aus der Ferne kann niemand
 * aufmachen, wir auch nicht.
 *
 * Geprüft wird:
 *   - der EUDI-Nachweis sperrt auf, auch in Abtipp-Schreibweise
 *   - das Entsperr-Geheimnis sperrt NICHT auf (die anderen drei Sperren öffnet es)
 *   - der Konto-Anker sperrt NICHT auf
 *   - beim Aufsperren wird der Merker gesetzt — ohne ihn schlösse sich das Gerät
 *     beim nächsten Kontakt sofort wieder in dasselbe, noch liegende Flag
 *   - der Bildschirm sagt die Wahrheit über sich selbst (S7) und benennt das
 *     Feld, das wirklich verlangt wird
 *   - Screenreader-Namen und Tap-Ziele ab 44×44 px (EAA, R5)
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

const HOST = '#device-suspension-host';
const BLANK = '/e2e-device-suspension-blank';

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
) as { settings: Record<string, string>; common: Record<string, string> };

const PROOF = 'ABCD2345EFGH6789JKLM2345';
const ANCHOR = 'a'.repeat(64);
const SECRET = 'WXYZ2345MNPQ6789RSTU2345';
const ISSUED_AT = '2026-08-18T10:00:00.000Z';

async function routeBlank(page: Page): Promise<void> {
  if (blankRouted.has(page)) return;
  await page.route(`**${BLANK}`, (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html><head>${REACT_PREAMBLE}</head><body></body></html>`,
    }),
  );
  blankRouted.add(page);
}

async function mount(page: Page, opts: { fingerprint?: string | null } = {}): Promise<void> {
  await routeBlank(page);
  await page.goto(BLANK);
  await page.evaluate(async (o) => {
    let m: typeof import('./device-suspension-ui.mount');
    try {
      m = await import('/tests/device-suspension-ui.mount.ts');
    } catch (e) {
      // Gegen einen Dev-Server aus einem FREMDEN Arbeitsordner schützt
      // tests/assert-own-dev-server.ts (globalSetup). Dieser Zweig bleibt als
      // lokales Netz: fehlt der Mount-Helfer, liefert der SPA-Fallback
      // index.html mit HTTP 200, und der Import platzt erst beim Auswerten.
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    await m.mountSuspended(o);
  }, opts);
  await page.waitForSelector(`${HOST} button`, { state: 'visible' });
}

const unlocked = (page: Page) =>
  page.evaluate(async () => (await import('/tests/device-suspension-ui.mount.ts')).wasUnlocked());
const stillLocked = (page: Page) =>
  page.evaluate(async () => (await import('/tests/device-suspension-ui.mount.ts')).stillLocked());
const liftedStamp = (page: Page) =>
  page.evaluate(async () => (await import('/tests/device-suspension-ui.mount.ts')).liftedStamp());

// Die Stilllegung hat ihre eigene Beschriftung: hier war nie ein Konto zu,
// sondern dieses Gerät. Steht hier wieder „Konto entsperren", ist die
// Unterscheidung an der Oberfläche verwischt.
const unlockBtn = (page: Page) =>
  page.getByRole('button', { name: de.settings.deviceSuspendedUnlockBtn });

test.describe('Fern-Stilllegung — Sperr-Bildschirm', () => {
  test('nur der EUDI-Nachweis sperrt auf — Entsperr-Geheimnis und Konto-Anker nicht', async ({ page }) => {
    await mount(page);

    const field = page.locator(`${HOST} input`).first();
    // Das Feld benennt den Wert, der wirklich verlangt wird — sonst tippt der
    // Mensch brav das Falsche ab.
    await expect(field).toHaveAttribute('aria-label', de.settings.eudiProofLabel);

    // Das Entsperr-Geheimnis öffnet die anderen drei Sperren. Diese nicht.
    await field.fill(SECRET);
    await unlockBtn(page).click();
    await expect(page.getByText(de.settings.unlockMismatch)).toBeVisible();
    expect(await unlocked(page), 'das Entsperr-Geheimnis hat aufgesperrt').toBe(false);

    // Der Konto-Anker liegt im Klartext beim Server — er darf hier erst recht
    // nichts aufmachen.
    await field.fill(ANCHOR);
    await unlockBtn(page).click();
    await expect(page.getByText(de.settings.unlockMismatch)).toBeVisible();
    expect(await unlocked(page), 'der Konto-Anker hat aufgesperrt').toBe(false);
    expect(await stillLocked(page), 'der Riegel ist gefallen').toBe(true);

    // Der Nachweis macht auf — und zwar so, wie ein Mensch ihn abschreibt.
    await field.fill('abcd-2345-efgh-6789-jklm-2345');
    await unlockBtn(page).click();
    await expect.poll(() => unlocked(page), { message: 'der Nachweis hat nicht aufgesperrt' }).toBe(true);
    expect(await stillLocked(page), 'der Riegel liegt noch').toBe(false);
  });

  test('beim Aufsperren wird die Stilllegung als erledigt gemerkt', async ({ page }) => {
    // Ohne diesen Merker liefe das Gerät beim nächsten Kontakt in dasselbe, noch
    // im Briefkasten liegende Flag — aus „kurz zugemacht" würde eine Dauersperre.
    await mount(page);
    expect(await liftedStamp(page), 'der Merker lag schon vorher').toBeNull();

    await page.locator(`${HOST} input`).first().fill(PROOF);
    await unlockBtn(page).click();
    await expect.poll(() => unlocked(page)).toBe(true);
    expect(await liftedStamp(page), 'die Stilllegung ist nicht als erledigt gemerkt').toBe(ISSUED_AT);
  });

  test('sagt die Wahrheit über sich selbst und über den Weg zurück', async ({ page }) => {
    await mount(page);
    const host = page.locator(HOST);
    // Was passiert ist und dass das Konto unberührt bleibt.
    await expect(host.getByText(de.settings.deviceSuspendedLockedTitle)).toBeVisible();
    await expect(host.getByText(de.settings.deviceSuspendedLockedBody)).toBeVisible();
    // Die ehrliche Grenze (S7): der Vergleich läuft auf diesem Gerät, und wer den
    // Speicher direkt ausliest, wird nicht aufgehalten.
    await expect(host.getByText(de.settings.unlockTruthEudi)).toBeVisible();
    // Die Wahrheits-Zeilen der ANDEREN Sperren dürfen hier nicht stehen — sie
    // sprechen vom Entsperr-Geheimnis bzw. vom Konto-Anker.
    await expect(host.getByText(de.settings.unlockTruthOwn)).toHaveCount(0);
    await expect(host.getByText(de.settings.unlockTruthLegacy)).toHaveCount(0);
  });

  test('EAA: Namen und Tap-Ziele', async ({ page }) => {
    await mount(page);
    // Nach dem Einblenden messen — eine laufende Animation liefert sonst zu
    // kleine Werte (EAA-Mess-Notizen in `lock-emergency.spec.ts`).
    await page.waitForTimeout(400);
    const buttons = page.locator(`${HOST} button:visible`);
    const n = await buttons.count();
    expect(n, 'keine bedienbaren Elemente gefunden').toBeGreaterThan(0);
    for (let i = 0; i < n; i++) {
      const b = buttons.nth(i);
      const name = ((await b.getAttribute('aria-label')) ?? (await b.innerText())).trim();
      expect(name, `Knopf ${i} ohne Namen für den Screenreader`).not.toBe('');
      const box = await b.boundingBox();
      expect(box, `Knopf „${name}" hat keine Fläche`).not.toBeNull();
      expect(Math.round(box!.height), `Knopf „${name}" ist zu flach`).toBeGreaterThanOrEqual(44);
      expect(Math.round(box!.width), `Knopf „${name}" ist zu schmal`).toBeGreaterThanOrEqual(44);
    }
    // Das Eingabefeld trägt einen Namen (es steht ohne sichtbare Beschriftung da).
    await expect(page.locator(`${HOST} input`).first()).toHaveAttribute('aria-label', de.settings.eudiProofLabel);
  });

  test('ohne Fingerabdruck steht die Sperre gar nicht erst', async ({ page }) => {
    // Ein Riegel ohne Weg zurück wäre ein Ziegelstein. `getDeviceLock()` wirft
    // einen solchen Eintrag weg — dieser Bildschirm bekäme ihn also nie zu sehen.
    // Hier wird er trotzdem gemountet: dann muss wenigstens der Grund dastehen,
    // statt gegen `undefined` zu vergleichen und stumm nichts zu tun.
    await mount(page, { fingerprint: null });
    await page.locator(`${HOST} input`).first().fill(PROOF);
    await unlockBtn(page).click();
    await expect(page.getByText(de.settings.deviceSuspendedNoFingerprint)).toBeVisible();
    expect(await unlocked(page), 'ohne Vergleichswert wurde aufgesperrt').toBe(false);
  });
});
