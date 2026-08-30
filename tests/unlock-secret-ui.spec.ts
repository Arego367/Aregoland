import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Entsperr-Geheimnis an der Oberfläche (Aufgabe 1061).
 *
 * Warum es diesen Test gibt: Die Trennung „der Server kennt den Tür-Öffner
 * nicht" ist von außen UNSICHTBAR. Beide Wege — der alte Anker und das neue
 * Geheimnis — enden im offenen Konto; fällt die Trennung still zurück, sieht
 * niemand etwas. Der Sperr-Bildschirm ist dabei die Stelle, an der ein Fehler
 * am teuersten ist: er nimmt die ganze App, und wer hier das Falsche eintippt,
 * bekommt keinen zweiten Weg.
 *
 * Geprüft wird:
 *   - der Server-Anker sperrt NICHT mehr auf, sobald ein Geheimnis da ist
 *   - solange keins da ist, sperrt der Anker weiter auf (Übergang — niemand
 *     sperrt sich durch das Update aus, harte Bedingung aus 1061a)
 *   - das Feld benennt den Wert, der wirklich verlangt wird — sonst tippt der
 *     Mensch brav das Falsche ab
 *   - die Einstellungs-Karte legt ein Geheimnis an, zeigt es, lässt es abtippen
 *     und schreibt es fest; ein Abbruch lässt NICHTS zurück (sonst wäre die Tür
 *     gegen einen Wert zu, den keiner kennt)
 *   - der Konto-Anker bleibt unangetastet — er ist weiter der Treffpunkt am
 *     Server, nur kein Türöffner mehr
 *   - der Sperr-Bildschirm sagt die WAHRHEIT über sich selbst (1061b): „wir
 *     können hier nicht aufsperren" nur dort, wo es stimmt — auf einem Gerät,
 *     das noch am Konto-Anker hängt, steht die ehrliche Fassung. Vorher stand
 *     der starke Satz unbedingt da, und er war falsch (S7)
 *   - Screenreader-Namen und Tap-Ziele ab 44×44 px (EAA)
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

const HOST = '#unlock-secret-host';

/**
 * Leere Seite auf dem Vite-Origin: die Modul-Importe gehen an den echten
 * Dev-Server, aber die App bootet NICHT — sonst legte ihre Startkette nebenher
 * ein Konto an und schriebe in denselben Speicher (Muster + Begründung in
 * `lock-screen.spec.ts`).
 */
const BLANK = '/e2e-unlock-secret-blank';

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

/** Ein gültig geformtes Entsperr-Geheimnis (24 Zeichen aus dem Alphabet). */
const SECRET = 'ABCD2345EFGH6789JKLM2345';
const ANCHOR = 'a'.repeat(64);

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

type Which = 'locked' | 'settings';

async function mount(page: Page, which: Which, opts: { secret?: string | null; anchor?: boolean } = {}): Promise<void> {
  await routeBlank(page);
  await page.goto(BLANK);
  await page.evaluate(async ({ w, o }) => {
    let m: typeof import('./unlock-secret-ui.mount');
    try {
      m = await import('/tests/unlock-secret-ui.mount.ts');
    } catch (e) {
      // Gegen einen Dev-Server aus einem FREMDEN Arbeitsordner schützt
      // tests/assert-own-dev-server.ts (globalSetup). Dieser Zweig bleibt als
      // lokales Netz: fehlt der Mount-Helfer, liefert der SPA-Fallback
      // index.html mit HTTP 200, und der Import platzt erst beim Auswerten.
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    if (w === 'locked') await m.mountLocked(o);
    else await m.mountSecuritySettings(o);
  }, { w: which, o: opts });
  await page.waitForSelector(`${HOST} button`, { state: 'visible' });
}

async function unlocked(page: Page): Promise<boolean> {
  return page.evaluate(async () => (await import('/tests/unlock-secret-ui.mount.ts')).wasUnlocked());
}

async function storedSecret(page: Page): Promise<string | null> {
  return page.evaluate(async () => (await import('/tests/unlock-secret-ui.mount.ts')).storedSecret());
}

async function storedAnchor(page: Page): Promise<string | null> {
  return page.evaluate(async () => (await import('/tests/unlock-secret-ui.mount.ts')).storedAnchor());
}

/** Ein eigenes Gerät gleicht das Geheimnis ab, während der Bildschirm steht. */
async function applySecretFromSibling(page: Page, value: string): Promise<void> {
  await page.evaluate(
    async (v) => (await import('/tests/unlock-secret-ui.mount.ts')).applyUnlockSecretFromSibling(v),
    value,
  );
}

/**
 * EAA: jedes bedienbare Element trägt einen Namen und ein Tap-Ziel ab 44×44 px.
 * Gemessen wird über `boundingBox` erst, wenn nichts mehr animiert — eine
 * laufende Einblendung liefert sonst zu kleine Werte (siehe die
 * EAA-Mess-Notizen in `lock-emergency.spec.ts`).
 */
async function expectTapTargets(page: Page, scope: string): Promise<void> {
  const buttons = page.locator(`${scope} button:visible`);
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
}

test.describe('Sperr-Bildschirm', () => {
  test('mit eigenem Geheimnis sperrt NUR das Geheimnis auf — der Server-Anker nicht', async ({ page }) => {
    await mount(page, 'locked', { secret: SECRET });

    const field = page.locator(`${HOST} input`).first();
    // Das Feld benennt den Wert, der wirklich verlangt wird.
    await expect(field).toHaveAttribute('aria-label', de.settings.unlockSecretLabel);

    // Der Wert, den der Server im Klartext liegen hat, macht nichts mehr auf.
    await field.fill(ANCHOR);
    await page.getByRole('button', { name: de.settings.accountLockedUnlockBtn }).click();
    await expect(page.getByText(de.settings.unlockMismatch)).toBeVisible();
    expect(await unlocked(page), 'der Server-Anker hat aufgesperrt').toBe(false);

    // Das eigene Geheimnis macht auf — auch in der Anzeige-Form mit Bindestrichen.
    await field.fill('abcd-2345-efgh-6789-jklm-2345');
    await page.getByRole('button', { name: de.settings.accountLockedUnlockBtn }).click();
    expect(await unlocked(page), 'das eigene Geheimnis hat nicht aufgesperrt').toBe(true);
  });

  test('ohne eigenes Geheimnis sperrt der Anker weiter auf (Übergang)', async ({ page }) => {
    await mount(page, 'locked', { secret: null });

    const field = page.locator(`${HOST} input`).first();
    // Solange nichts Eigenes da ist, verlangt das Feld den alten Wert — und
    // sagt das auch.
    await expect(field).toHaveAttribute('aria-label', de.settings.accountLockedHashLabel);

    await field.fill(ANCHOR);
    await page.getByRole('button', { name: de.settings.accountLockedUnlockBtn }).click();
    expect(await unlocked(page), 'ein Bestandsgerät kommt nicht mehr rein').toBe(true);
  });

  test('sagt die Wahrheit über sich selbst — je nachdem, was das Gerät hat', async ({ page }) => {
    // 1061b: Vorher stand hier unbedingt „Ohne EUDI kommt hier niemand rein —
    // auch wir nicht". Das war falsch, solange der Server den öffnenden Wert
    // kennt. Jetzt hängt der Satz am Zustand DIESES Geräts, und beide Fassungen
    // müssen an ihrem Platz stehen — ein Sicherheits-Versprechen ohne Deckung
    // ist Werbung (S7).
    await mount(page, 'locked', { secret: SECRET });
    await expect(page.getByText(de.settings.unlockTruthOwn)).toBeVisible();
    await expect(page.getByText(de.settings.unlockTruthLegacy)).toHaveCount(0);

    await mount(page, 'locked', { secret: null });
    await expect(page.getByText(de.settings.unlockTruthLegacy)).toBeVisible();
    await expect(page.getByText(de.settings.unlockTruthOwn)).toHaveCount(0);
  });

  test('liegt gar kein öffnender Wert, steht die dritte Fassung', async ({ page }) => {
    // 1261: Die Auswahl hing nur an der HALBEN Bedingung — ohne eigenes
    // Geheimnis ist `legacyOnly` wahr, auch wenn gar kein Anker mehr da ist. Der
    // starke Satz „sperrt noch mit deinem EUDI-Hash auf" stand dann über einer
    // Meldung, die seit 1195 sagt, dass hier überhaupt kein Wert mehr passt.
    // Zwei Sätze, die sich widersprechen, in dem Text, den der Ausgesperrte
    // liest (S7).
    await mount(page, 'locked', { secret: null, anchor: false });
    await expect(page.getByText(de.settings.unlockTruthNone)).toBeVisible();
    await expect(page.getByText(de.settings.unlockTruthLegacy)).toHaveCount(0);
    await expect(page.getByText(de.settings.unlockTruthOwn)).toHaveCount(0);
  });

  test('gleicht ein eigenes Gerät das Geheimnis ab, zieht die Zeile mit', async ({ page }) => {
    // Bei der Selbst-Sperre läuft das Netz weiter: ein Geschwister-Gerät kann das
    // Geheimnis JETZT herüberreichen, während dieser Bildschirm steht. Bliebe die
    // Zeile stehen, stünde „hier liegt kein Wert" über einem Feld, das gerade
    // wieder aufgeht — dieselbe Sorte falscher Satz, nur andersherum. Der neue
    // Zustand muss also am selben Nachzug hängen wie die Feld-Beschriftung.
    await mount(page, 'locked', { secret: null, anchor: false });
    await expect(page.getByText(de.settings.unlockTruthNone)).toBeVisible();

    await applySecretFromSibling(page, SECRET);
    await expect(page.getByText(de.settings.unlockTruthOwn)).toBeVisible();
    await expect(page.getByText(de.settings.unlockTruthNone)).toHaveCount(0);
    // Und das Feld verlangt jetzt wirklich den neuen Wert.
    await expect(page.locator(`${HOST} input`).first()).toHaveAttribute(
      'aria-label',
      de.settings.unlockSecretLabel,
    );
  });

  test('bedienbar für Screenreader und Finger (EAA)', async ({ page }) => {
    await mount(page, 'locked', { secret: SECRET });
    await expectTapTargets(page, `${HOST} [role="dialog"]`);
  });
});

test.describe('Karte „Entsperr-Geheimnis"', () => {
  const openCard = async (page: Page) => {
    await page.getByRole('button', { name: de.settings.unlockSecretTitle }).click();
  };

  test('legt ein Geheimnis an — zeigen, abtippen, festschreiben', async ({ page }) => {
    await mount(page, 'settings', { secret: null });
    await openCard(page);

    // Solange keins da ist, sagt die Karte ehrlich, woran das Gerät hängt.
    await expect(page.getByText(de.settings.unlockSecretMissingNotice)).toBeVisible();
    expect(await storedSecret(page)).toBeNull();

    await page.getByRole('button', { name: de.settings.unlockSecretCreateBtn }).click();
    await expect(page.getByText(de.settings.unlockSecretSetupShow)).toBeVisible();

    // Der gezeigte Wert liegt noch NICHT im Speicher — erst das Abtippen
    // schreibt ihn fest.
    const shown = (await page.locator('.font-mono').first().innerText()).trim();
    expect(shown, 'kein Wert auf dem Schirm').toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){5}$/);
    expect(await storedSecret(page), 'das Zeigen allein hat schon festgeschrieben').toBeNull();

    await page.getByRole('button', { name: de.settings.securityLockLastContactEudiSetupSaved }).click();
    await expect(page.getByText(de.settings.unlockSecretSetupConfirm)).toBeVisible();
    // Beim Abfragen steht der Wert mit Absicht nicht mehr da.
    await expect(page.getByText(shown)).toHaveCount(0);

    // Ein falscher Wert schreibt nichts fest.
    await page.locator('#unlockSecretProof').fill('ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ');
    await page.getByRole('button', { name: de.settings.unlockSecretSetupConfirmBtn }).click();
    await expect(page.getByText(de.settings.unlockMismatch)).toBeVisible();
    expect(await storedSecret(page)).toBeNull();

    await page.locator('#unlockSecretProof').fill(shown);
    await page.getByRole('button', { name: de.settings.unlockSecretSetupConfirmBtn }).click();

    const saved = await storedSecret(page);
    expect(saved, 'nach dem Abtippen liegt nichts im Speicher').toBe(shown.replace(/-/g, ''));
    // Und der Konto-Anker steht unangetastet da: er bleibt der Treffpunkt am
    // Server, er macht nur keine Tür mehr auf.
    expect(await storedAnchor(page)).toBe(ANCHOR);
  });

  test('ein Abbruch lässt nichts zurück', async ({ page }) => {
    await mount(page, 'settings', { secret: null });
    await openCard(page);
    await page.getByRole('button', { name: de.settings.unlockSecretCreateBtn }).click();
    await expect(page.getByText(de.settings.unlockSecretSetupShow)).toBeVisible();

    await page.getByRole('button', { name: de.common.cancel }).click();
    // Wäre hier schon etwas festgeschrieben, wäre die Tür gegen einen Wert zu,
    // den der Mensch nur kurz gesehen und nicht bestätigt hat.
    expect(await storedSecret(page)).toBeNull();
    await expect(page.getByText(de.settings.unlockSecretMissingNotice)).toBeVisible();
  });

  test('zeigt ein vorhandenes Geheimnis erst auf Knopfdruck', async ({ page }) => {
    await mount(page, 'settings', { secret: SECRET });
    await openCard(page);

    // Beim Aufklappen steht er NICHT da (Schulter-Mitleser).
    await expect(page.getByText('ABCD-2345-EFGH-6789-JKLM-2345')).toHaveCount(0);
    await expect(page.getByText(de.settings.unlockSecretMissingNotice)).toHaveCount(0);

    await page.getByRole('button', { name: de.settings.unlockSecretShowBtn }).click();
    await expect(page.getByText('ABCD-2345-EFGH-6789-JKLM-2345')).toBeVisible();

    await page.getByRole('button', { name: de.settings.unlockSecretHideBtn }).click();
    await expect(page.getByText('ABCD-2345-EFGH-6789-JKLM-2345')).toHaveCount(0);
  });

  test('der Notknopf zeigt vorher, womit wieder aufgesperrt wird', async ({ page }) => {
    await mount(page, 'settings', { secret: SECRET });
    await page.getByRole('button', { name: de.settings.selfLockTitle }).click();
    // `exact`: „Sperren" steckt auch im Karten-Kopf „Gerät jetzt sperren".
    await page.getByRole('button', { name: de.settings.selfLockBtn, exact: true }).click();

    await expect(page.getByText(de.settings.selfLockConfirmSecretIntro)).toBeVisible();
    await expect(page.getByText('ABCD-2345-EFGH-6789-JKLM-2345')).toBeVisible();
  });

  test('bedienbar für Screenreader und Finger (EAA)', async ({ page }) => {
    await mount(page, 'settings', { secret: SECRET });
    await openCard(page);
    await page.getByRole('button', { name: de.settings.unlockSecretShowBtn }).click();
    await expectTapTargets(page, HOST);
  });
});
