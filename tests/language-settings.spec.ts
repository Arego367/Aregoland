import { test, expect, type Page } from '@playwright/test';

/**
 * Der spätere Sprachwechsel in den Einstellungen (2 Account Module.md 2.4.4)
 * am echt gerenderten `AppSettingsTab`.
 *
 * Er muss genauso laufen wie die Wahl beim ersten Start (Card 0.31): die Größe
 * steht VOR dem Laden da, und geht es nicht (Sprache noch nie geladen + gerade
 * kein Netz), sagt es das — statt still auf der alten Sprache zu bleiben. Das
 * ist die leise Sorte Fehler: der Nutzer tippt eine Sprache an, die Liste
 * springt zurück, und niemand erklärt warum.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

const HOST = '#language-settings-host';

async function mount(page: Page, language: string): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (lng) => {
    let m: typeof import('./language-settings.mount');
    try {
      m = await import('/tests/language-settings.mount.ts');
    } catch (e) {
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    await m.mountLanguageSettings({ language: lng });
  }, language);
  await page.waitForSelector(`${HOST} button`, { state: 'visible' });
}

/** Die Sprach-Karte aufklappen (Akkordeon, startet zu). */
async function openLanguageCard(page: Page): Promise<void> {
  await page.locator(HOST).getByRole('button', { name: 'Sprache', exact: true }).click();
  await page.locator(HOST).getByRole('radiogroup', { name: 'Sprache' }).waitFor();
}

const gewaehlteSprache = (page: Page) => page.evaluate(() => localStorage.getItem('aregoland_language'));

test('Jede Sprache zeigt ihre echte Größe — die eigene liegt schon da', async ({ page }) => {
  await mount(page, 'de');
  await openLanguageCard(page);

  const gruppe = page.locator(HOST).getByRole('radiogroup', { name: 'Sprache' });
  const deutsch = gruppe.getByRole('radio').filter({ hasText: 'Deutsch' });
  const italienisch = gruppe.getByRole('radio').filter({ hasText: 'Italiano' });

  // Die aktive Sprache ist schon da — eine Download-Größe wäre dort eine
  // Falschaussage.
  await expect(deutsch).toContainText('Auf diesem Gerät');

  // Die anderen tragen die ECHTE Größe aus der Bau-Liste (nicht eingetippt).
  const erwartet = await page.evaluate(async () => {
    const mod = await import('/src/i18n/i18n.ts');
    const { formatBytes } = await import('/src/app/lib/storage-limit.ts');
    return formatBytes(mod.localeSize('it')!.gzipBytes);
  });
  await expect(italienisch).toContainText(erwartet);
  await expect(italienisch).toContainText('Größe');
});

test('Ohne Netz: Hinweis statt stiller Rückkehr — und ein Weg zurück', async ({ page }) => {
  await mount(page, 'de');
  await page.route('**/locales/it.json*', (route) => route.abort('failed'));
  await openLanguageCard(page);

  const gruppe = page.locator(HOST).getByRole('radiogroup', { name: 'Sprache' });
  await gruppe.getByRole('radio').filter({ hasText: 'Italiano' }).click();

  // Sichtbar erklärt, die Auswahl steht wieder auf der alten Sprache, und die
  // Wahl wurde nicht gemerkt.
  await expect(page.locator(HOST).getByText('Zum Laden brauchst du einmal Internet')).toBeVisible();
  await expect(page.locator(HOST).getByRole('radio', { checked: true })).toContainText('Deutsch');
  expect(await gewaehlteSprache(page)).toBe('de');

  // Der zweite Anlauf braucht einen frischen Start (der Browser hält den
  // gescheiterten Ladeversuch fest) — dafür steht der Knopf da.
  await expect(page.locator(HOST).getByRole('button', { name: /Nochmal versuchen/ })).toBeVisible();
});

test('Mit Netz wechselt die Seite die Sprache — samt Rückstand aus der Quelle', async ({ page }) => {
  await mount(page, 'de');
  await openLanguageCard(page);

  const gruppe = page.locator(HOST).getByRole('radiogroup', { name: 'Sprache' });
  await gruppe.getByRole('radio').filter({ hasText: 'Italiano' }).click();

  await expect.poll(() => gewaehlteSprache(page)).toBe('it');
  // Die Seite steht jetzt in der neuen Sprache: die Karte heißt italienisch.
  await expect(page.locator(HOST).getByRole('button', { name: 'Lingua', exact: true })).toBeVisible();
  // Und der Übersetzungs-Rückstand kommt als deutscher Wortlaut aus dem EIGENEN
  // Bündel (Card 0.30, beim Bauen eingesetzt) — nicht als roher Schlüssel.
  await expect(page.locator(HOST).getByRole('radio', { checked: true })).toContainText('Auf diesem Gerät');
});

test('Zwei schnelle Wahlen: die spätere gilt — die Liste bleibt beim Laden wählbar', async ({ page }) => {
  // Card 0.31 „Two quick choices" (3205d): Französisch lädt noch, man tippt
  // Deutsch zurück. Vorher war die ganze Liste während des Ladens gesperrt —
  // die zweite Wahl ging gar nicht, und das späte Bündel stellte auf Französisch.
  await mount(page, 'de');
  let freigeben: () => void = () => {};
  const gehalten = new Promise<void>((resolve) => { freigeben = resolve; });
  await page.route('**/locales/fr.json*', async (route) => { await gehalten; await route.continue(); });
  await openLanguageCard(page);

  const gruppe = page.locator(HOST).getByRole('radiogroup', { name: 'Sprache' });
  await gruppe.getByRole('radio').filter({ hasText: 'Français' }).click();
  await expect(page.locator(HOST).getByRole('progressbar')).toBeVisible();
  // Kein `force`: die Wahl muss wirklich bedienbar sein.
  await gruppe.getByRole('radio').filter({ hasText: 'Deutsch' }).click({ timeout: 2000 });
  freigeben();
  await page.waitForTimeout(1500);

  await expect(page.locator(HOST).getByRole('radio', { checked: true })).toContainText('Deutsch');
  expect(await page.evaluate(() => document.documentElement.lang)).toBe('de');
  expect(await gewaehlteSprache(page)).toBe('de');
  await expect(page.locator(HOST).getByRole('progressbar')).toHaveCount(0);
});
