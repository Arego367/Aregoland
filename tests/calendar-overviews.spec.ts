import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Die Gesamt-Listen im Alltag (5 Alltag Modul.md 5.65) — je ein Vollbild-
 * Überblick über ALLE Termine / Aufgaben / Listen, geöffnet aus dem Drei-Punkte-
 * Menü. Geprüft wird Aras' Kern-Vorgabe (Aufgabe 842): Vergangenes/Erledigtes
 * steht OBEN, der Anlege-Knopf in der MITTE bei „jetzt", Kommendes UNTEN — und
 * dass die Zeilen/Knöpfe bedienbar ankommen (EAA: Screenreader-Name + 44×44).
 *
 * Läuft am echt gerenderten Bauteil über die baseURL gegen den Dev-Server DIESES
 * Arbeitsordners (playwright.config.ts + assert-own-dev-server.ts).
 */

async function mount(page: Page, which: 'mountTasks' | 'mountEvents' | 'mountLists'): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (name) => {
    let m: Record<string, () => Promise<void>>;
    try {
      m = (await import('/tests/calendar-overviews.mount.ts')) as unknown as Record<string, () => Promise<void>>;
    } catch (e) {
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    await m[name]();
  }, which);
}

/** Mittelpunkt-Y einer Locator-Box (kurz, weil mehrfach gebraucht). */
async function midY(page: Page, locatorName: RegExp | string, exact = false): Promise<number> {
  const box = await page.getByText(locatorName, { exact }).first().boundingBox();
  expect(box, `„${String(locatorName)}" hat keine Box`).not.toBeNull();
  return box!.y + box!.height / 2;
}

test('Aufgaben: Erledigtes oben, „jetzt"-Anlegeknopf, Offenes unten', async ({ page }) => {
  await mount(page, 'mountTasks');

  await expect(page.getByText('Alle Aufgaben')).toBeVisible();

  // Der „jetzt"-Trenner + der Anlege-Knopf in der Mitte.
  await expect(page.getByText('Jetzt', { exact: true })).toBeVisible();
  const create = page.getByRole('button', { name: 'Neue Aufgabe' });
  await expect(create).toBeVisible();
  const cb = await stableBoundingBox(create);
  expect(cb!.height, 'Anlege-Knopf zu niedrig (EAA 44px)').toBeGreaterThanOrEqual(44);

  const done = page.getByRole('button', { name: /Erledigte Aufgabe/ });
  const future = page.getByRole('button', { name: /Aufgabe morgen/ });
  const nodate = page.getByRole('button', { name: /Aufgabe ohne Datum/ });
  await expect(done).toBeVisible();
  await expect(future).toBeVisible();
  await expect(nodate).toBeVisible();

  // EAA: jede Zeile trägt einen Screenreader-Namen und ein 44px-Tap-Ziel.
  const rb = await stableBoundingBox(done);
  expect(rb!.height, 'Aufgaben-Zeile zu niedrig (EAA 44px)').toBeGreaterThanOrEqual(44);

  // Kern-Vorgabe: Erledigtes ÜBER „jetzt", Offenes UNTER „jetzt".
  const nowY = await midY(page, 'Jetzt', true);
  const doneY = (await done.boundingBox())!.y;
  const futureY = (await future.boundingBox())!.y;
  const nodateY = (await nodate.boundingBox())!.y;
  expect(doneY, 'Erledigte Aufgabe muss ÜBER „jetzt" stehen').toBeLessThan(nowY);
  expect(futureY, 'Kommende Aufgabe muss UNTER „jetzt" stehen').toBeGreaterThan(nowY);
  expect(nodateY, 'Aufgabe ohne Datum rollt an „jetzt" (unten)').toBeGreaterThan(nowY);
});

test('Termine: gestern oben, morgen unten, Anlegeknopf in der Mitte', async ({ page }) => {
  await mount(page, 'mountEvents');

  await expect(page.getByText('Alle Termine')).toBeVisible();
  await expect(page.getByText('Jetzt', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Neuer Termin' })).toBeVisible();

  const past = page.getByRole('button', { name: /Termin gestern/ });
  const future = page.getByRole('button', { name: /Termin morgen/ });
  await expect(past).toBeVisible();
  await expect(future).toBeVisible();

  const nowY = await midY(page, 'Jetzt', true);
  expect((await past.boundingBox())!.y, 'Termin gestern muss OBEN stehen').toBeLessThan(nowY);
  expect((await future.boundingBox())!.y, 'Termin morgen muss UNTEN stehen').toBeGreaterThan(nowY);

  // Regression: eine zweijährliche Serie (nächstes Vorkommen ~2 Jahre voraus,
  // also >400 Tage) muss als KOMMEND unter „jetzt" landen — nicht als vergangen.
  const biennial = page.getByRole('button', { name: /Termin in zwei Jahren/ });
  await expect(biennial).toBeVisible();
  expect((await biennial.boundingBox())!.y, 'Weit entfernte Serie muss UNTEN (kommend) stehen').toBeGreaterThan(nowY);
});

test('Listen: alle Listen sichtbar, Anlegeknopf da', async ({ page }) => {
  await mount(page, 'mountLists');

  await expect(page.getByText('Alle Listen')).toBeVisible();
  await expect(page.getByRole('button', { name: /Einkaufen/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Urlaub packen/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Neue Liste' })).toBeVisible();
});
