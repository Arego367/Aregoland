import { test, expect, type Page } from '@playwright/test';

/**
 * Die Bedienoberfläche der Übertragungs-Schleuse (894, `0 App Module.md` 0.36):
 * der app-weite Tempo-Regler und der Vorrang je Art
 * (`src/app/components/settings/TransferSettingsTab.tsx`).
 *
 * Warum es diesen Test gibt: Zwischen der Oberfläche und der Schleuse liegt nur
 * die Ablage auf dem Gerät. Schreibt der Regler dorthin nichts (oder das
 * Falsche), sieht die Karte trotzdem richtig aus — der Nutzer stellt etwas ein,
 * und es passiert nie etwas. Genau die „leise kaputt"-Klasse.
 *
 * Geprüft wird am gerenderten Baustein:
 *   - der Regler schreibt einen echten Wert in die Ablage, aus der die Schleuse
 *     liest — und zwar erst beim Loslassen, nicht bei jedem Schritt
 *   - das obere Ende heißt ausgeschrieben „Unbegrenzt" und LÖSCHT den Deckel
 *   - der Wert steht sichtbar UND in der Sprachausgabe (`aria-valuetext`)
 *   - die Erklärzeile sagt die zwei Grenzen (was der Regler NICHT bremst)
 *   - der Vorrang je Art landet unter der richtigen Kennung in der Ablage
 *   - die Vorgaben stimmen: Chat sofort, Sicherung im Hintergrund
 *   - „Anruf" wird nirgends als Wahl angeboten (es gibt die Klasse nicht)
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

const HOST = '#transfer-settings-host';

async function mount(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/transfer-settings.mount.ts');
    await m.mountTransferSettings();
  });
  await page.locator(HOST).getByRole('slider', { name: 'Nie schneller als' }).waitFor();
}

async function stored(page: Page): Promise<{ rate: string | null; priority: string | null }> {
  return page.evaluate(async () => {
    const m = await import('/tests/transfer-settings.mount.ts');
    return m.readStored();
  });
}

const regler = (page: Page) => page.locator(HOST).getByRole('slider', { name: 'Nie schneller als' });

test.describe('Übertragungs-Einstellungen (894)', () => {
  test('der Regler steht ab Werk auf „Unbegrenzt" und ohne Deckel in der Ablage', async ({
    page,
  }) => {
    await mount(page);
    const s = regler(page);
    await expect(s).toHaveAttribute('aria-valuetext', 'Unbegrenzt');
    await expect(page.locator(HOST)).toContainText('Unbegrenzt');
    expect((await stored(page)).rate).toBeNull();
  });

  test('gezogen wird ein echter Wert gespeichert — und erst beim Loslassen', async ({ page }) => {
    await mount(page);
    const s = regler(page);
    await s.focus();

    // Eine Raste vom oberen Ende nach unten: 50 MB/s.
    await page.keyboard.down('ArrowLeft');
    await expect(s).toHaveAttribute('aria-valuetext', '50 MB pro Sekunde');
    // Solange die Taste unten ist, steht noch nichts in der Ablage.
    expect((await stored(page)).rate).toBeNull();

    await page.keyboard.up('ArrowLeft');
    expect((await stored(page)).rate).toBe(String(50 * 1024 * 1024));

    // Weiter herunter — die Zahl steht ausgeschrieben mit Einheit da.
    await page.keyboard.press('Home');
    await expect(s).toHaveAttribute('aria-valuetext', '0,25 MB pro Sekunde');
    await expect(page.locator(HOST)).toContainText('0,25 MB pro Sekunde');
    expect((await stored(page)).rate).toBe(String(Math.floor(0.25 * 1024 * 1024)));

    // Und zurück ans obere Ende: „Unbegrenzt" nimmt den Deckel wirklich weg.
    await page.keyboard.press('End');
    await expect(s).toHaveAttribute('aria-valuetext', 'Unbegrenzt');
    expect((await stored(page)).rate).toBeNull();
  });

  test('die Erklärzeile nennt die Grenzen, statt mehr zu versprechen', async ({ page }) => {
    await mount(page);
    const karte = page.locator(HOST);
    // Was er bremst …
    await expect(karte).toContainText('Gilt für alles, was du verschickst');
    // … und was nicht (894f): fremdes Senden und Anrufe.
    await expect(karte).toContainText('kommt so schnell, wie sein Gerät sendet');
    await expect(karte).toContainText('Anrufe bremst der Regler nie');
  });

  test('Vorrang: Vorgaben stimmen und eine Änderung landet in der Ablage', async ({ page }) => {
    await mount(page);
    const chat = page.locator(HOST).getByRole('radiogroup', { name: /Vorrang für Menschen/ });
    const sicherung = page.locator(HOST).getByRole('radiogroup', { name: /Vorrang für Sicherung/ });

    // Vorgabe nach Art: was der Mensch sieht, geht vor; Selbsttätiges hinten.
    await expect(chat.getByRole('radio', { name: 'Sofort' })).toHaveAttribute('aria-checked', 'true');
    await expect(sicherung.getByRole('radio', { name: 'Im Hintergrund' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    // Vorgaben stehen NICHT in der Ablage — sie gelten, solange nichts abweicht.
    expect((await stored(page)).priority).toBeNull();

    await chat.getByRole('radio', { name: 'Im Hintergrund' }).click();
    await expect(chat.getByRole('radio', { name: 'Im Hintergrund' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(JSON.parse((await stored(page)).priority ?? '{}')).toEqual({ menschen: 'hintergrund' });

    // Zurück auf die Vorgabe → der Eintrag verschwindet wieder.
    await chat.getByRole('radio', { name: 'Sofort' }).click();
    expect((await stored(page)).priority).toBeNull();
  });

  test('keine Wahl „Anruf" — die Klasse gibt es nicht', async ({ page }) => {
    await mount(page);
    await expect(page.locator(HOST).getByRole('radio', { name: /Anruf/i })).toHaveCount(0);
  });
});
