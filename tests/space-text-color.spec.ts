import { test, expect, type BrowserContext } from '@playwright/test';

/**
 * Die Schriftfarbe des Hauses kommt auf der Flaeche an (0 App Module.md 0.1.42).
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

/**
 * Fall aufbauen und die Farbe des Haus-Titels auf der Kachel zurueckgeben.
 *
 * Jeder Fall bekommt eine EIGENE Seite, kein weiteres `goto` auf derselben
 * (1472). Im Dev-Betrieb laedt jeder Seitenaufbau ~500 einzelne Quell-Module,
 * und nach dem vierten `goto` auf derselben Seite ist der Renderer am Ende:
 * der dynamische Import stirbt dann mit `Failed to fetch dynamically imported
 * module`. Dieser Lauf ruft genau VIERMAL auf — er stand also exakt auf der
 * Kante und fiel je nach Kopfstand der Maschine mal um, mal nicht (auf dem
 * Bau-Server gruen, auf der geteilten Maschine rot). Ausfuehrlich in
 * `ui-standard-audit.suite.ts` bei `measure`.
 */
async function titelFarbe(ctx: BrowserContext, fall: string, dark: boolean): Promise<string> {
  const page = await ctx.newPage();
  try {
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
    return await titel.evaluate((el) => getComputedStyle(el).color);
  } finally {
    await page.close();
  }
}

const WEISS = 'rgb(255, 255, 255)';
const SCHWARZ = 'rgb(0, 0, 0)';

for (const dark of [false, true]) {
  const themeName = dark ? 'Dunkel' : 'Hell';

  test(`Haus-Schriftfarbe — ${themeName}`, async ({ page }) => {
    const ctx = page.context();
    // 1. Nichts gewaehlt: die Kachel traegt WEISS.
    //
    //    Bis 1172h stand hier das Gegenteil („darf nicht weiss sein"), und der
    //    Grund war „Bestand nicht veraendern" — ohne Wahl sollte jede Stelle
    //    bei ihrer Text-Rolle bleiben, damit sich kein bestehendes Haus
    //    umfaerbt. Diese Vorgabe wurde getroffen, ohne den Kontrast zu messen.
    //    Der Ansichts-Modus des UI-Standard-Pruefers hat ihn dann gemessen:
    //    der Haus-Name kam in Hell auf 3,40 : 1, die Beschreibung auf 1,40 : 1
    //    (in Dunkel 2,13 : 1) — die zweite Zeile war praktisch unsichtbar, und
    //    zwar bei JEDEM Haus ohne eigene Wahl, also bei fast allen.
    //
    //    Damit beissen sich zwei Grundsaetze, und G1 loest es: Recht (R5)
    //    schlaegt Produkt. Die Kachel ist eine voll-deckende Palette-Flaeche,
    //    und fuer die sagt 0.1.2 seit jeher „weisse Aufschrift" (gemessen
    //    4,62 : 1 bis 5,71 : 1 auf allen acht Toenen). Die Vorgabe von damals
    //    ist damit nicht gebrochen, sondern angepasst (A10).
    const ohne = await titelFarbe(ctx, 'liste-ohne-wahl', dark);
    expect(ohne, 'ohne Wahl steht die Aufschrift weiss (0.1.2)').toBe(WEISS);

    // 2. Die Wahl setzt sich durch — und zwar in BEIDEN Erscheinungsbildern
    //    gleich. Der Grund darunter ist ein fester Mittelton; kippte die
    //    Aufschrift mit dem Theme, waere die Wahl in einem der beiden falsch.
    //
    //    „Dunkel" ist weiterhin waehlbar, obwohl schwarz auf den Solid-Toenen
    //    nur 3,68 : 1 bis 4,24 : 1 haelt: es ist die ausdrueckliche Wahl des
    //    Hauses fuer seine eigene Flaeche (0.1.42). Was wir OHNE Wahl setzen,
    //    ist dagegen unsere Entscheidung — und die muss halten.
    expect(await titelFarbe(ctx, 'liste-hell', dark)).toBe(WEISS);
    expect(await titelFarbe(ctx, 'liste-dunkel', dark)).toBe(SCHWARZ);

    // 3. Ein erfundener Wert aus dem Sync traegt nichts in die Oberflaeche —
    //    er landet auf demselben Stand wie „nichts gewaehlt".
    expect(await titelFarbe(ctx, 'liste-unsinn', dark)).toBe(ohne);
  });
}
