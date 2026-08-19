/**
 * Der Hinweis auf die zwei Fingerabdruck-Abfragen im Export-Dialog
 * (Aufgabe 1178, `2 Mein Konto Modul.md` 2.6.7), am echt gerenderten
 * `GdprExportDialog`.
 *
 * Warum das einen Test verdient: Der Satz hängt an EINER Bedingung
 * (`identity.keyType === 'webauthn'`), und beide Richtungen sind still falsch.
 * Fehlt er bei einem Passkey-Konto, liest sich die zweite Abfrage wie „die
 * erste hat nicht geklappt" — wer sie wegdrückt, verliert eine Kategorie seiner
 * Auskunft. Erscheint er bei einem Software- oder Keystore-Konto, kündigt die
 * App eine Abfrage an, die dort nie kommt (beide signieren ohne Dialog). Ein
 * Klick-Test sieht in beiden Fällen nichts: der Dialog öffnet und schließt
 * normal, und ein fehlender Satz erzeugt keinen Fehler.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */
import { test, expect, type Page } from '@playwright/test';

/** Der Hinweis, sprachunabhängig am Anfangsstück des deutschen Satzes erkannt. */
const HINWEIS = /fragt beim Export zweimal nach dem Fingerabdruck/;

async function oeffne(page: Page, keyType: 'webauthn' | 'android-keystore' | 'jwk'): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (kt) => {
    const mod = await import('/tests/gdpr-export-two-prompts.mount.ts');
    await mod.mountGdprExportDialog(kt);
  }, keyType);
  // Der Dialog selbst muss stehen, sonst prüfte ein „nicht sichtbar" nur, dass
  // gar nichts gerendert wurde.
  await expect(page.getByText('Daten exportieren')).toBeVisible();
}

test('Passkey-Konto: der Dialog kündigt die zwei Abfragen an', async ({ page }) => {
  await oeffne(page, 'webauthn');

  const hinweis = page.getByText(HINWEIS);
  await expect(hinweis).toBeVisible();

  // Er steht VOR dem Export, nicht hinterher: der Knopf ist noch da und aktiv.
  await expect(page.getByRole('button', { name: 'Exportieren' })).toBeEnabled();

  // Kein roher Schlüssel im Satz und kein Fehler-Ton — er sagt, was passiert.
  const text = (await hinweis.textContent()) ?? '';
  expect(text).not.toContain('gdprExport');
  expect(text).toContain('Bestätige beide');
});

test('Android-Keystore: kein Hinweis (signiert ohne Abfrage)', async ({ page }) => {
  await oeffne(page, 'android-keystore');
  await expect(page.getByText(HINWEIS)).toHaveCount(0);
});

test('Software-Schlüssel: kein Hinweis (signiert ohne Abfrage)', async ({ page }) => {
  await oeffne(page, 'jwk');
  await expect(page.getByText(HINWEIS)).toHaveCount(0);
});
