import { test, expect, type Page } from '@playwright/test';

/**
 * Der Hilfe-Verweis (0 App Module.md 0.1.34) springt ins KAPITEL — nicht an den
 * Anfang der Anleitung.
 *
 * Warum es diese Prüfung im Browser gibt: Der Sprung hängt an einer Reihenfolge,
 * die sich nur im echten Aufbau zeigt. Die Anleitung wird nachgeladen, die
 * Hilfe-Seite reicht Datei und Kapitel erst beim Einhängen weiter, und der
 * Sprung darf genau einmal passieren — aber eben nicht zu früh (Text noch nicht
 * da) und nicht zu spät (Auftrag schon abgeräumt). Genau dort war die erste
 * Fassung falsch: ein Aufräumer brach den Sprung ab, den er auslösen sollte.
 * Beim Klicken sieht man davon nichts — die Seite geht auf, nur eben oben.
 *
 * Gedeckt ist hier der Weg, auf dem die Anleitung FRISCH eingehängt wird
 * (Hilfe-Menü offen, Bedienung noch nicht) — dieselbe Reihenfolge, die ein Tipp
 * auf den Verweis auslöst.
 */

const DATEI = '2 Mein Konto Bedienung.md';

/** App starten und ein bestätigtes Alter setzen — sonst deckt Willkommen alles zu. */
async function seedVerifiedAge(page: Page): Promise<void> {
  await page.goto('/');
  // Erst warten, bis die App wirklich steht, DANN das Alter setzen: schreibt man
  // zu früh, legt der Start danach seinen eigenen (unbestätigten) Alters-Eintrag
  // darüber, und die Willkommen-Schicht deckt die Oberfläche zu. Bei kaltem
  // Entwicklungs-Server passiert genau das — ein fester Wartewert trägt nicht.
  await page.waitForSelector('[data-testid="dashboard-tile-diary"]', { timeout: 30_000 });
  await page.evaluate(() => {
    localStorage.setItem(
      'aregoland_fsk',
      JSON.stringify({
        level: 18,
        verified: true,
        verifiedAt: new Date().toISOString(),
        method: 'eudi',
        eudiHash: 'help-link-jump-test',
      }),
    );
  });
  await page.reload();
  await page.waitForSelector('[data-testid="dashboard-tile-diary"]', { timeout: 15_000 });
  // Deutliche Meldung, falls das Alter doch nicht sitzt — sonst scheitert unten
  // nur ein Klick am Nichts und zeigt auf die falsche Ursache.
  await expect(page.getByRole('heading', { name: 'Willkommen bei Aregoland' })).toHaveCount(0);
}

async function openHelpMenu(page: Page): Promise<void> {
  await seedVerifiedAge(page);
  await page.click('[data-app-menu="header"]');
  await page.getByText('Hilfe', { exact: true }).click();
  // Auf dem Hilfe-Menü stehen bleiben: die Anleitung soll gleich FRISCH
  // eingehängt werden, so wie nach einem Tipp auf den Verweis.
  await expect(page.getByText('Bedienung', { exact: true })).toBeVisible();
}

/** Verlangt dasselbe wie der Verweis: diese Datei, dieses Kapitel. */
async function requestChapter(page: Page, section: string | null): Promise<void> {
  await page.evaluate(
    ({ file, section }) => {
      window.dispatchEvent(
        new CustomEvent('aregoland-open-bedienung', {
          detail: section ? { file, section } : { file },
        }),
      );
    },
    { file: DATEI, section },
  );
}

test('Verweis mit Kapitel landet im Kapitel — Fokus sitzt auf der Überschrift', async ({ page }) => {
  await openHelpMenu(page);
  await requestChapter(page, 'Backup & Wiederherstellung');

  const ueberschrift = page.getByRole('heading', { name: 'Backup & Wiederherstellung' });
  await expect(ueberschrift).toBeVisible();

  // EAA: Tastatur und Screenreader lesen ab dem Kapitel weiter, nicht von vorn.
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.id ?? ''))
    .toBe('kapitel-backup-wiederherstellung');

  // Der Beweis, dass wirklich gesprungen wurde: der Anfang der Anleitung ist
  // aus dem Sichtfeld gescrollt. Stünde die Seite oben, wäre er noch da.
  await expect(page.getByRole('heading', { name: 'Was ist das?' })).not.toBeInViewport();
  await expect(ueberschrift).toBeInViewport();
});

test('Verweis ohne Kapitel öffnet die Anleitung oben', async ({ page }) => {
  await openHelpMenu(page);
  await requestChapter(page, null);

  await expect(page.getByRole('heading', { name: 'Was ist das?' })).toBeInViewport();
});

test('Umbenanntes Kapitel führt nicht ins Leere — die Anleitung geht trotzdem auf', async ({ page }) => {
  await openHelpMenu(page);
  await requestChapter(page, 'Dieses Kapitel gibt es nicht mehr');

  // Kein Absturz, kein leerer Bildschirm: die Datei steht offen, eben oben.
  await expect(page.getByRole('heading', { name: 'Was ist das?' })).toBeInViewport();
});

/**
 * Der ganze Weg an einer echten Seite: antippen → Bildschirm-Wechsel → Anleitung
 * → Kapitel. Der obere Teil deckt den Sprung ab, sobald die Anleitung eingehängt
 * wird; hier kommt das Stück davor dazu — dass der Verweis sein Ziel über den
 * Bildschirm-Wechsel hinweg behält. Genau das kann kein Ereignis allein leisten:
 * beim Antippen gibt es die Hilfe-Seite noch gar nicht.
 */
test('Tipp auf den Verweis im Erscheinungsbild landet im richtigen Kapitel', async ({ page }) => {
  await seedVerifiedAge(page);

  await page.click('[data-app-menu="header"]');
  await page.getByText('Einstellungen', { exact: true }).first().click();
  await page.getByText('Erscheinungsbild', { exact: true }).first().click();

  const verweis = page.getByRole('button', { name: /Erscheinungsbild.*Bedienungsanleitung/ });
  await expect(verweis).toBeVisible();
  await verweis.click();

  await expect(page.getByRole('heading', { name: 'Erscheinungsbild' })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.id ?? ''))
    .toBe('kapitel-erscheinungsbild');
  // Wirklich gesprungen: der Anfang der Anleitung ist aus dem Sichtfeld.
  await expect(page.getByRole('heading', { name: 'Was ist das?' })).not.toBeInViewport();
});

test('Die aufgelösten Erklär-Boxen stehen nicht mehr auf ihren Seiten', async ({ page }) => {
  await seedVerifiedAge(page);

  await page.click('[data-app-menu="header"]');
  await page.getByText('Einstellungen', { exact: true }).first().click();
  await page.getByText('Erscheinungsbild', { exact: true }).first().click();

  // Der frühere Dauer-Hinweis „du kannst nichts unleserlich machen".
  await expect(page.getByText('die App passt die Helligkeit', { exact: false })).toHaveCount(0);
});

/**
 * Dieselbe Runde für die Sicherheits-Seite. Sie kam zuletzt dran, weil ihr
 * Kapitel erst geschrieben werden musste — und ihr Kapitel ist das einzige, das
 * im selben Zug frisch nach `public/bedienung` gespiegelt wurde. Genau da wäre
 * der Verweis still ins Leere gelaufen, wenn Spiegel oder gebündelter Index
 * hinterhergehinkt hätten.
 */
test('Sicherheits-Seite: Erklär-Box weg, Verweis führt ins neue Kapitel', async ({ page }) => {
  await seedVerifiedAge(page);

  await page.click('[data-app-menu="header"]');
  await page.getByText('Einstellungen', { exact: true }).first().click();
  await page.getByText('Sicherheit', { exact: true }).first().click();

  // Die frühere Dauer-Erklärung „Zusätzliche Schlösser für den Fall…".
  await expect(page.getByText('Zusätzliche Schlösser', { exact: false })).toHaveCount(0);
  // Der Geräte-Typ bleibt — das ist ein gerade geltender Zustand, keine Erklärung.
  await expect(page.getByText(/Sicherheits-Chip|liegt dein Schlüssel als Software/)).toBeVisible();

  const verweis = page.getByRole('button', { name: /Geräteverlust.*Bedienungsanleitung/ });
  await expect(verweis).toBeVisible();
  await verweis.click();

  await expect(page.getByRole('heading', { name: 'Schalter gegen Geräteverlust' })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.id ?? ''))
    .toBe('kapitel-schalter-gegen-geraeteverlust');
  await expect(page.getByRole('heading', { name: 'Was ist das?' })).not.toBeInViewport();
});
