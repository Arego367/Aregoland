import { test, expect, type Page } from '@playwright/test';

/**
 * Die Schriftfarbe des Hauses kommt auf der Flaeche an (0 App Modul.md 0.1.42).
 *
 * Der Logik-Teil haengt am Smoke (`space-text-color.smoke.mjs`) — hier geht es
 * um die Strecke danach, die kein Smoke sieht: liest die echte Haus-Kachel den
 * Erscheinungsbild-Speicher, und malt sie die gewaehlte Farbe wirklich?
 *
 * Gemessen wird die FARBE am Bildpunkt, nicht der Klassen-Name. Ein Klassen-Name
 * beweist nichts: `text-white` neben einer Text-Rolle im selben Attribut sieht
 * richtig aus und verliert trotzdem, weil ueber die Reihenfolge im erzeugten
 * Stylesheet entschieden wird und nicht ueber die im class-Attribut.
 *
 * Faelle: `space-text-color.mount.ts`.
 */

const MOUNT = '/tests/space-text-color.mount.ts';
const HAUS = 'Familie Wilkat';

interface MountModule {
  mountCase: (caseId: string, dark: boolean) => Promise<void>;
}

/** Fall aufbauen und die Farbe des Haus-Titels auf der Kachel zurueckgeben. */
async function titelFarbe(page: Page, fall: string, dark: boolean): Promise<string> {
  await page.goto('/');
  await page.evaluate(
    async ({ modul, id, isDark }) => {
      const m = (await import(modul)) as MountModule;
      await m.mountCase(id, isDark);
    },
    { modul: MOUNT, id: fall, isDark: dark },
  );
  const titel = page.locator('#ui-standard-audit-host h3', { hasText: HAUS }).first();
  await expect(titel).toBeVisible({ timeout: 10_000 });
  return titel.evaluate((el) => getComputedStyle(el).color);
}

const WEISS = 'rgb(255, 255, 255)';
const SCHWARZ = 'rgb(0, 0, 0)';

for (const dark of [false, true]) {
  const themeName = dark ? 'Dunkel' : 'Hell';

  test(`Haus-Schriftfarbe — ${themeName}`, async ({ page }) => {
    // 1. Nichts gewaehlt: die Kachel bleibt bei der Text-Rolle. Faellt sie
    //    still auf „hell", faerbt sich JEDES Haus um, das die Einstellung nie
    //    angefasst hat — genau das war die Vorgabe („Bestand nicht veraendern").
    const ohne = await titelFarbe(page, 'liste-ohne-wahl', dark);
    expect(ohne, 'ohne Wahl darf nicht weiss sein').not.toBe(WEISS);
    expect(ohne, 'ohne Wahl darf nicht schwarz sein').not.toBe(SCHWARZ);

    // 2. Die Wahl setzt sich durch — und zwar in BEIDEN Erscheinungsbildern
    //    gleich. Der Grund darunter ist ein fester Mittelton; kippte die
    //    Aufschrift mit dem Theme, waere die Wahl in einem der beiden falsch.
    expect(await titelFarbe(page, 'liste-hell', dark)).toBe(WEISS);
    expect(await titelFarbe(page, 'liste-dunkel', dark)).toBe(SCHWARZ);

    // 3. Ein erfundener Wert aus dem Sync traegt nichts in die Oberflaeche.
    expect(await titelFarbe(page, 'liste-unsinn', dark)).toBe(ohne);
  });
}
