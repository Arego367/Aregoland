import { test, expect, type Page } from '@playwright/test';

/**
 * „Heute" im Alltag — der Eintrag im Profil-Menü und sein Sprung (5 Alltag
 * Modul.md 5.3).
 *
 * Der Knopf saß bis zum 06.08.2026 als Pille in der Kalender-Werkzeugleiste und
 * ist von dort ins Profil-Menü gewandert, damit die Leiste auf dem Seitenrand
 * stehen kann und trotzdem einzeilig bleibt (0.1.50; die Rechnung steht in
 * `seitenrand.spec.ts`). Dieser Umzug ist der Grund für diesen Prüflauf:
 *
 *   - `seitenrand.spec.ts` klagt seitdem ein, dass „Heute" NICHT in der Leiste
 *     steht — es misst die Leistenbreite ohne die Pille.
 *   - Dass es dafür im Menü ANKOMMT, klagte bis dahin nichts ein. Wer den
 *     Eintrag aus `actions` entfernt, macht damit beide Läufe grün und die
 *     Funktion unerreichbar: kein Fehler, keine leere Fläche, sie ist einfach
 *     weg. Genau so gemeldet worden (Support #118, Aras: „der heute button ist
 *     weg aus alltag").
 *
 * Geprüft wird darum das Paar — Eintrag da UND er springt —, und zwar in allen
 * drei Ansichten. Die drei sind nicht redundant: `goToday()` hat pro Ansicht
 * einen eigenen Zweig (Monat setzt das Datum, Tage zusätzlich den rollenden
 * Anker, Alltag den Tages-String), und jeder kann für sich brechen.
 *
 * Gemessen wird an der Datums-Anzeige der Werkzeugleiste, also an dem, was der
 * Nutzer liest — nicht am State. Erst wegblättern, dann zurückspringen: ein
 * Lauf, der nur „steht auf heute" prüft, wäre auch dann grün, wenn „Heute" gar
 * nichts tut.
 */

async function openApp(page: Page): Promise<void> {
  // Hinter der Test-Adresse steht nur Vite, kein Signaling-Server — dieselben
  // drei Attrappen wie in `seitenrand.spec.ts`, sonst hängt das Anlegen der
  // Identität am Netz bzw. läuft in einen 404.
  await page.route('**/identity/id-taken*', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }),
  );
  await page.route('**/identity/revocation-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }),
  );
  await page.route('**/identity/suspension-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }),
  );

  await page.goto('/');
  await page.evaluate(async () => {
    // Die ECHTEN Funktionen der App statt selbstgebauter localStorage-Einträge:
    // ein erfundenes Objekt hält der Bootstrap für ungültig und legt still eine
    // frische Identität an (gleiche Begründung wie in `seitenrand.spec.ts`).
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Heute Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    // Ohne Stufe liegt die Willkommen-Fläche als `fixed inset-0` über allem und
    // schluckt jeden Klick. TESTPHASE: `method: "self"` ist der normale Weg.
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'self' });
  });
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-menschen"]', { state: 'visible' });
}

/**
 * Die Datums-Anzeige rechts in der Werkzeugleiste — „Mi, 26. Aug." (Alltag),
 * „Aug. 26" (Monat), „ab 26. Aug." (Tage).
 *
 * Gelesen wird die Gruppe um den Zurück-Pfeil, nicht ein eigener Testhaken: die
 * Anzeige ist in allen drei Ansichten ein nackter `<span>` zwischen den beiden
 * Pfeilen, und der Pfeil trägt als einziges Element dort einen stabilen Namen.
 */
async function dateLabel(page: Page): Promise<string> {
  const group = page.getByRole('button', { name: 'Vorheriger' }).first().locator('xpath=..');
  return (await group.innerText()).replace(/\s+/g, ' ').trim();
}

/** Profil-Menü am Avatar öffnen und „Heute" antippen — der echte Klickpfad. */
async function clickHeute(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Menü' }).first().click();
  const eintrag = page.getByRole('menuitem', { name: 'Heute' });
  await expect(eintrag, '„Heute" fehlt im Profil-Menü des Alltag').toBeVisible();
  await eintrag.click();
}

const ANSICHTEN = [
  { tab: 'Alltag', aktivAbStart: true },
  { tab: 'Monat', aktivAbStart: false },
  { tab: 'Tage', aktivAbStart: false },
] as const;

test('„Heute" liegt im Profil-Menü und springt in allen drei Ansichten zurück auf heute', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('dashboard-tile-calendar').click();

  for (const { tab, aktivAbStart } of ANSICHTEN) {
    const reiter = page.getByRole('tab', { name: tab, exact: true });
    if (!aktivAbStart) await reiter.click();
    await expect(reiter).toHaveAttribute('aria-selected', 'true');

    const heute = await dateLabel(page);

    // Wegblättern. Dreimal, damit auch im Monat sicher ein anderer Monat steht
    // — einmal reicht dort zwar auch, aber drei Schritte machen den Unterschied
    // unabhängig davon, an welchem Tag des Monats der Lauf stattfindet.
    for (let i = 0; i < 3; i++) {
      await page.getByRole('button', { name: 'Vorheriger' }).first().click();
    }
    const weg = await dateLabel(page);
    expect(weg, `${tab}: Zurück-Pfeil hat die Anzeige nicht verändert — der Lauf misst nichts`).not.toBe(heute);

    await clickHeute(page);
    expect(await dateLabel(page), `${tab}: „Heute" springt nicht auf heute`).toBe(heute);
  }
});
