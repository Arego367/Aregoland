import { test, expect, type Page } from '@playwright/test';

/**
 * Die lokale Link-Prüfung an der zentralen Link-Fläche `ContentLink`
 * (Aufgabe 866b, 2 Mein Konto Modul.md → Sicherheit).
 *
 * Warum es diesen Test gibt: Eine Sicherheits-Warnung ist nur so viel wert wie
 * ihre Treffsicherheit — und beide Fehlerrichtungen sind still. Warnt sie zu
 * selten, öffnet ein Kind die Betrugsseite und niemand merkt, dass die Prüfung
 * gar nicht lief (Schalter aus, Liste nicht geladen, Feld nicht eingelesen).
 * Warnt sie zu oft, klickt man die Warnung nach der dritten harmlosen Seite
 * weg — dann schützt sie beim echten Treffer auch nicht mehr. Beides sieht man
 * dem Code nicht an.
 *
 * Geprüft wird:
 *   - gelistete Adresse → sichtbar markiert UND das Antippen öffnet nicht,
 *     sondern fragt; „Trotzdem öffnen" öffnet, „Nicht öffnen" nicht
 *   - harmlose Adresse → normaler Link, keine Warnung, kein Dialog
 *   - Geschwister-Adresse unter demselben Namen → KEINE Warnung (kein
 *     Hochrollen auf die Eltern-Domain)
 *   - Schalter aus → gar keine Prüfung, auch für die gelistete Adresse
 *   - Schalter an, aber keine Liste auf dem Gerät → keine Warnung, kein Fehler
 *   - „Links erlauben" aus → gar kein klickbarer Link (838b bleibt vorrangig)
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

type MountOptions = Parameters<
  typeof import('./link-safety-check.mount')['mountLinkSafetyCheck']
>[0];

const RISKY = 'gelistete Adresse';
const SIBLING = 'Geschwister-Adresse';
const SAFE = 'harmlose Adresse';

async function mount(page: Page, opts: MountOptions): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (o) => {
    const m = await import('/tests/link-safety-check.mount.ts');
    await m.mountLinkSafetyCheck(o);
  }, opts);
}

async function openedUrls(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const m = await import('/tests/link-safety-check.mount.ts');
    return m.getOpenedUrls();
  });
}

test.describe('Link-Sicherheitsprüfung — Warnung', () => {
  test('gelistete Adresse: markiert, fragt nach, öffnet erst auf Bestätigung', async ({ page }) => {
    await mount(page, { language: 'de', safetyOn: true, withLists: true });

    // Sichtbar markiert — und für Screenreader benannt, nicht nur eingefärbt.
    const risky = page.getByRole('link', { name: new RegExp(RISKY) });
    await expect(risky).toContainText('als gefährlich gemeldet');
    await expect(risky).toHaveClass(/text-danger/);

    // Antippen öffnet NICHT, sondern fragt.
    await risky.click();
    await expect(page.getByText('Vorsicht — diese Adresse ist gemeldet')).toBeVisible();
    await expect(page.getByText('boese-eins.example')).toBeVisible();
    expect(await openedUrls(page)).toEqual([]);

    // „Nicht öffnen" schließt, ohne zu öffnen.
    await page.getByRole('button', { name: 'Nicht öffnen' }).click();
    await expect(page.getByText('Vorsicht — diese Adresse ist gemeldet')).toHaveCount(0);
    expect(await openedUrls(page)).toEqual([]);

    // „Trotzdem öffnen" öffnet — verboten wird nichts.
    await risky.click();
    await page.getByRole('button', { name: 'Trotzdem öffnen' }).click();
    expect(await openedUrls(page)).toEqual(['https://boese-eins.example/anmelden?a=1']);
  });

  test('harmlose und Geschwister-Adresse bleiben unmarkiert', async ({ page }) => {
    await mount(page, { language: 'de', safetyOn: true, withLists: true });

    for (const name of [SAFE, SIBLING]) {
      const link = page.getByRole('link', { name: new RegExp(name) });
      await expect(link).not.toContainText('als gefährlich gemeldet');
      await expect(link).not.toHaveClass(/text-danger/);
    }
  });

  test('Schalter aus: keine Prüfung, auch nicht für die gelistete Adresse', async ({ page }) => {
    await mount(page, { language: 'de', safetyOn: false, withLists: true });

    const risky = page.getByRole('link', { name: new RegExp(RISKY) });
    await expect(risky).not.toContainText('als gefährlich gemeldet');
    await risky.click();
    await expect(page.getByText('Vorsicht — diese Adresse ist gemeldet')).toHaveCount(0);
  });

  test('Schalter an ohne Liste: keine Warnung, kein Fehler', async ({ page }) => {
    await mount(page, { language: 'de', safetyOn: true, withLists: false });

    const risky = page.getByRole('link', { name: new RegExp(RISKY) });
    await expect(risky).toBeVisible();
    await expect(risky).not.toContainText('als gefährlich gemeldet');
  });

  test('„Links erlauben" aus schlägt die Prüfung: gar kein klickbarer Link', async ({ page }) => {
    await mount(page, { language: 'de', safetyOn: true, withLists: true, linksAllowed: false });

    await expect(page.getByRole('link', { name: new RegExp(RISKY) })).toHaveCount(0);
    // Der ausgeschaltete Link bleibt antippbar und erklärt sich (838d).
    await page.getByRole('button', { name: new RegExp(RISKY) }).click();
    // Auf den eigenen Toast-Host eingegrenzt: der der laufenden App liegt im
    // ausgeblendeten Wurzel-Knoten und wäre ein zweiter, unsichtbarer Treffer.
    await expect(
      page.locator('#link-safety-check-toast-host').getByText(/Links sind ausgeschaltet/),
    ).toBeVisible();
  });
});
