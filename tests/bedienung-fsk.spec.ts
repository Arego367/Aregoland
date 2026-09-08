/**
 * FSK-Stufen an der Bedienungs-Anleitung (1057k).
 *
 * Die Anleitung ist selbst Oberfläche und folgt Katalog-Regel 1
 * (`Doku/Agenten/FSK-Stufen.md`). Ein Kapitel eines gestuften Moduls ist unter
 * der Stufe **gar nicht erreichbar** — sonst wäre es ein STÄRKERER Hinweis als
 * die graue Kachel, die wir verboten haben: es nennt die Funktion nicht nur, es
 * erklärt sie. Heute trifft das `9 Geld Bedienung.md`, mit Konto-Nummer,
 * Überweisungscode und Anleitung zum Überweisen.
 *
 * 1354t: Die Schwelle ist von 18 auf 12 gewandert, sie ist nicht weggefallen.
 * Bis dahin hing das Kapitel an der KACHEL (`tile:money`, damals 18); die steht
 * seit 1354j auf 0, und über sie gemessen wäre das Kapitel damit für JEDES
 * Konto frei — mit IBAN und Anleitung zum Überweisen. Ein Kapitel hängt darum
 * an dem Merkmal, das seinen INHALT trägt: hier `money:donate` (12).
 *
 * Geprüft werden alle Wege in den Text, nicht nur der offensichtliche:
 *   1. FSK 6  → „Geld" fehlt in der Liste.
 *   2. FSK 6  → die Volltext-Suche findet es auch über ein Wort AUS DEM TEXT nicht.
 *   3. FSK 12 → beides ist da (sonst wäre 1 und 2 auch mit kaputter Liste grün).
 *
 * Die Gegenprobe steht bewusst auf 12 und nicht mehr auf 18: sie nagelt die
 * Grenze fest, wo sie steht. Mit 18 bliebe der Lauf auch dann grün, wenn das
 * Kapitel versehentlich erst ab 16 erschiene.
 *
 * Der Sprung-Verweis (0.1.34) und das Auflösen der offenen Datei hängen am
 * selben gefilterten Index wie Liste und Suche — sie sind damit von derselben
 * Prüfung mit abgedeckt.
 */

import { test, expect, type Page } from '@playwright/test';

const SUCHE = '[aria-label="In der Bedienungsanleitung suchen …"]';

/**
 * App hochfahren, Stufe setzen, Hilfe → Bedienung öffnen.
 * Navigation wie in `bedienung-tagebuch.spec.ts` — erst warten, bis die App
 * wirklich steht, DANN das Alter setzen, sonst legt der Start seinen eigenen
 * unbestätigten Eintrag darüber und die Willkommen-Schicht deckt alles zu.
 */
async function openBedienung(page: Page, level: number): Promise<void> {
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-diary"]', { timeout: 30_000 });
  await page.evaluate((lvl) => {
    localStorage.setItem(
      'aregoland_fsk',
      JSON.stringify({
        level: lvl,
        verified: true,
        verifiedAt: new Date().toISOString(),
        method: lvl >= 12 ? 'eudi' : 'parent',
        eudiHash: 'bedienung-fsk-test',
      }),
    );
  }, level);
  await page.reload();
  await page.waitForSelector('[data-testid="dashboard-tile-diary"]', { timeout: 15_000 });

  await page.click('[aria-label="Menü"]');
  await page.getByText('Hilfe', { exact: true }).click();
  await page.getByText('Bedienung', { exact: true }).click();
  await page.waitForSelector(SUCHE, { timeout: 15_000 });
}

test('FSK 6: das Geld-Kapitel steht nicht in der Bedienungs-Liste', async ({ page }) => {
  await openBedienung(page, 6);

  // Die freien Kapitel sind da …
  await expect(page.getByRole('button', { name: 'Tagebuch', exact: true })).toBeVisible();
  // … das gestufte nicht.
  await expect(page.getByRole('button', { name: 'Geld', exact: true })).toHaveCount(0);
});

test('FSK 6: auch die Volltext-Suche führt nicht zum Geld-Kapitel', async ({ page }) => {
  await openBedienung(page, 6);

  // „Spende" steht NICHT im Titel, nur im Text — über die Volltext-Suche wäre
  // das Kapitel sonst erreichbar, auch wenn es aus der Liste gefiltert ist.
  // Genau das war der Weg, den die Liste allein nicht zumacht.
  await page.fill(SUCHE, 'Spende');
  await expect(page.getByRole('button', { name: 'Geld', exact: true })).toHaveCount(0);
});

test('FSK 12: Liste und Suche zeigen das Geld-Kapitel', async ({ page }) => {
  // Gegenprobe — ohne sie wären die beiden Prüfungen oben auch mit einer
  // komplett kaputten Bedienung grün. 12 statt 18: genau die Stufe, ab der das
  // Kapitel erscheinen soll.
  await openBedienung(page, 12);

  const eintrag = page.getByRole('button', { name: 'Geld', exact: true });
  await expect(eintrag).toBeVisible();

  await page.fill(SUCHE, 'Spende');
  await expect(page.getByRole('button', { name: 'Geld', exact: true })).toBeVisible();
});
