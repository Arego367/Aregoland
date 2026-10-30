import { test, expect, type Page } from '@playwright/test';

/**
 * Kalender-Suche: der Datumsbereich „von – bis" passt auf den Schirm (5.22).
 *
 * Anlass (2845): Alltag → Lupe „Suchen" → Filter. Die beiden Datumsfelder
 * standen mit `flex-1` in einer Zeile, aber ohne `min-w-0` — jedes behielt die
 * min-content-Breite seines Eingabefelds, und „bis" lief bei 390 px 27 px, bei
 * 360 px 57 px über den rechten Rand hinaus. Die rechte Hälfte (mit dem
 * Auswähler-Knopf) war nicht erreichbar.
 *
 * Gemessen wird die gezeichnete Hülle beider Felder (Eingabe + Auswähler-Knopf)
 * am echten Klickpfad, auf den beiden schmalsten Breiten, die wir bedienen.
 */

async function openApp(page: Page): Promise<void> {
  // Dieselben drei Attrappen wie in `seitenrand.spec.ts`: hinter der
  // Test-Adresse steht nur Vite, kein Signaling-Server.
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
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Suche Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    // TESTPHASE: `method: "self"` ist der normale Weg.
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'self' });
  });
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-menschen"]', { state: 'visible' });
}

for (const width of [360, 390]) {
  test(`Such-Filter: „von" und „bis" stehen ganz im Bild bei ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await openApp(page);
    await page.getByTestId('dashboard-tile-calendar').click();
    await page.getByRole('tab', { name: 'Tag', exact: true }).click();
    // 3452i: die Lupe steht im Kopf, nicht mehr im Menü.
    await page.getByRole('banner').getByRole('button', { name: 'Suchen', exact: true }).click();
    await page.getByRole('button', { name: 'Filter ein-/ausblenden' }).click();

    for (const name of ['Von', 'Bis']) {
      const input = page.getByRole('textbox', { name, exact: true });
      await expect(input, `Datumsfeld „${name}" nicht aufgeklappt`).toBeVisible();
      // Die Hülle — Eingabe und Auswähler-Knopf zusammen. Erst wenn die
      // Aufklapp-Bewegung steht, ist die Breite die endgültige.
      const shell = input.locator('xpath=..');
      await expect
        .poll(async () => {
          const box = await shell.boundingBox();
          return box ? Math.round(box.x + box.width) : Infinity;
        }, { message: `Datumsfeld „${name}" ragt über den rechten Rand (${width} px)` })
        .toBeLessThanOrEqual(width);
      const box = (await shell.boundingBox())!;
      expect(box.x, `Datumsfeld „${name}" ragt über den linken Rand`).toBeGreaterThanOrEqual(0);
    }
  });
}
