import { test, expect, type Page } from '@playwright/test';

/**
 * Der Haus-Look kommt an — und geht wieder (0 App Module.md 0.1.54, 6.86).
 *
 * Der Logik-Teil haengt am Smoke (`space-look.smoke.mjs`): was durch die
 * Pruefung kommt, was reist, was lokal bleibt. Hier geht es um die Strecke
 * danach, die kein Smoke sieht — die REICHWEITE:
 *
 *   • Im Haus greift der Look wirklich (die Farb-Kanaele auf `<html>` stehen
 *     auf den Werten des Hauses, nicht auf denen des Nutzers).
 *   • Beim Verlassen faellt ALLES zurueck. Das ist die eigentliche Gefahr:
 *     bliebe ein Kanal stehen, traegt ein Haus seine Farbe in die ganze uebrige
 *     App des Nutzers — sichtbar erst irgendwann spaeter, ohne Zusammenhang.
 *   • Ein Haus OHNE Look aendert nichts (Bestand).
 *   • Das Mitglied kann ihn fuer sich abschalten (Ebene 3).
 *
 * Gemessen wird an `<html>`, weil genau dort das Erscheinungsbild sitzt
 * (theme.ts) — ein Klassen-Name oder ein React-Zustand bewiese nichts.
 *
 * Faelle: `space-look.mount.ts`.
 */

const MOUNT = '/tests/space-look.mount.ts';
const HAUS = 'Familie Wilkat';

// Die Werte des NUTZERS im Testbestand (theme.ts: Default „blue", Hintergrund
// neutral) und die des HAUSES (space-look.mount.ts: pink + warm).
const NUTZER = { accentH: '252', bgC: '0', bgH: '0' };
const HAUS_LOOK = { accentH: '350', bgC: '0.012', bgH: '70' };

interface MountModule {
  mountCase: (caseId: string, dark: boolean) => Promise<void>;
  unmountCase: () => Promise<void>;
}

interface Kanaele {
  accentH: string;
  bgC: string;
  bgH: string;
}

/** Die drei Farb-Kanaele, die der Haus-Look ueberhaupt anfassen darf. */
async function kanaele(page: Page): Promise<Kanaele> {
  return page.evaluate(() => {
    const s = getComputedStyle(document.documentElement);
    return {
      accentH: s.getPropertyValue('--accent-h').trim(),
      bgC: s.getPropertyValue('--bg-c').trim(),
      bgH: s.getPropertyValue('--bg-h').trim(),
    };
  });
}

/** Fall aufbauen — der Schirm startet in der Haus-LISTE, also ausserhalb des Hauses. */
async function fall(page: Page, id: string): Promise<void> {
  await page.goto('/');
  // Erst warten, bis die App im ausgeblendeten `#root` ihr eigenes Theme
  // angewendet hat (App.tsx, `applyTheme(loadTheme())` setzt `--accent-h` als
  // Inline-Wert; boot-theme.js tut das nie). Kommt dieser Start NACH dem Gang
  // ins Haus, überschreibt er den Haus-Look mit dem des Nutzers — die Messung
  // sähe dann einen Fehler, den es nicht gibt (gemessen in 2762: je nach
  // Hell/Dunkel des Starts kippte „Modul-Wechsel“ in bis zu 2 von 3 Läufen).
  await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--accent-h') !== '', null, { timeout: 15_000 });
  await page.evaluate(
    async ({ modul, fallId }) => {
      const m = (await import(modul)) as MountModule;
      await m.mountCase(fallId, true);
    },
    { modul: MOUNT, fallId: id },
  );
  await expect(page.locator('#ui-standard-audit-host h3', { hasText: HAUS }).first()).toBeVisible({ timeout: 15_000 });
}

/** Ins Haus gehen (Klick auf die Kachel in der Liste). */
async function insHaus(page: Page): Promise<void> {
  await page.locator('#ui-standard-audit-host h3', { hasText: HAUS }).first().click();
  // Im Haus steht der Name im Kopf, nicht mehr als Kachel-Ueberschrift.
  await expect(page.locator('#ui-standard-audit-host h1', { hasText: HAUS }).first()).toBeVisible({ timeout: 15_000 });
}

test('Haus-Look greift im Haus und faellt beim Verlassen zurueck', async ({ page }) => {
  await fall(page, 'mit-look');

  // 1. Vor dem Haus gilt das Erscheinungsbild des Nutzers.
  expect(await kanaele(page)).toEqual(NUTZER);

  // 2. Im Haus gilt der Look des Hauses — beide Hebel.
  await insHaus(page);
  expect(await kanaele(page)).toEqual(HAUS_LOOK);

  // 3. Zurueck in die Liste: ALLES faellt zurueck. Bliebe ein Kanal stehen,
  //    faerbte das Haus die uebrige App des Nutzers mit.
  await page.getByRole('button', { name: 'Zurück' }).first().click();
  await expect(page.locator('#ui-standard-audit-host h3', { hasText: HAUS }).first()).toBeVisible({ timeout: 15_000 });
  expect(await kanaele(page)).toEqual(NUTZER);
});

test('der Look geht auch beim Modul-Wechsel mit', async ({ page }) => {
  // Der zweite Weg aus dem Haus heraus, und der gefaehrlichere: der Nutzer geht
  // nicht zurueck, sondern in ein anderes Modul — der Haus-Schirm wird abgebaut,
  // ohne dass vorher jemand „zurueck" gedrueckt hat. Ohne Aufraeumen beim Abbau
  // traegt das Haus seine Farbe in die ganze uebrige App, und zwar ohne
  // sichtbaren Zusammenhang zum Haus.
  await fall(page, 'mit-look');
  await insHaus(page);
  expect(await kanaele(page)).toEqual(HAUS_LOOK);

  await page.evaluate(async (modul) => {
    const m = (await import(modul)) as MountModule;
    await m.unmountCase();
  }, MOUNT);
  expect(await kanaele(page)).toEqual(NUTZER);
});

test('der Gruender stellt den Look ein und sieht ihn sofort', async ({ page }) => {
  // Der Weg des Gruenders: Haus → Kachel „Einstellungen" → „Erscheinungsbild"
  // → Schalter → Grundfarbe. Er sitzt beim Einstellen selbst im Haus, sieht die
  // Wirkung also sofort — genau das wird hier gemessen.
  await fall(page, 'ohne-look');
  await insHaus(page);
  const host = page.locator('#ui-standard-audit-host');

  await host.getByRole('button', { name: 'Einstellungen' }).first().click();
  await host.getByRole('button', { name: 'Erscheinungsbild' }).first().click();

  // Ohne Schalter gibt es die zwei Reihen gar nicht — ein Haus hat einen Look
  // oder keinen.
  await expect(host.getByRole('radiogroup', { name: 'Grundfarbe des Hauses' })).toHaveCount(0);

  await host.getByRole('switch', { name: 'Eigenes Aussehen fürs Haus' }).first().click();
  const farben = host.getByRole('radiogroup', { name: 'Grundfarbe des Hauses' });
  await expect(farben).toBeVisible();

  // Beim Einschalten steht der Akzent auf der Haus-Farbe (blau) — der Nutzer
  // hat denselben Ton, es aendert sich also nichts. Erst eine andere Wahl ist
  // sichtbar.
  await farben.getByRole('radio', { name: 'Pink' }).click();
  expect((await kanaele(page)).accentH).toBe(HAUS_LOOK.accentH);
});

test('ein Haus ohne Look aendert nichts', async ({ page }) => {
  await fall(page, 'ohne-look');
  expect(await kanaele(page)).toEqual(NUTZER);
  await insHaus(page);
  expect(await kanaele(page)).toEqual(NUTZER);
});

test('das Mitglied behaelt sein eigenes Aussehen (Ebene 3)', async ({ page }) => {
  await fall(page, 'abgeschaltet');
  await insHaus(page);
  expect(await kanaele(page)).toEqual(NUTZER);
});

test('ein erfundener Wert aus dem Sync traegt nichts in die Oberflaeche', async ({ page }) => {
  await fall(page, 'unsinn');
  await insHaus(page);
  expect(await kanaele(page)).toEqual(NUTZER);
});
