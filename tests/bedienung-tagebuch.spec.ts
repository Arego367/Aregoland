import { test, expect, type Page } from '@playwright/test';
import { existsSync, readdirSync, readFileSync } from 'fs';
import path from 'path';

/**
 * Das Tagebuch-Kapitel muss in der Bedienung in der App ankommen.
 *
 * Warum es diese Prüfung gibt: Die Bedienungs-Doku pflegt der CEO in der
 * KZ-Doku; in die App kommt sie nur über einen Kopier-Schritt von Hand
 * (scripts/sync-bedienung.mjs). Genau deshalb hat das Tagebuch-Kapitel
 * gefehlt — es lag in der Quelle, hat die App aber nie erreicht, und
 * niemandem ist es aufgefallen.
 *
 * Was diese Datei deckt — und was NICHT:
 *  - Die Oberflächen-Prüfungen brauchen nur public/bedienung und laufen überall.
 *  - Der Wächter unten prüft den TEXT, nicht nur die Datei-Namen: er schlägt an,
 *    wenn ein Kapitel fehlt (der Tagebuch-Fall) UND wenn ein gespiegeltes
 *    Kapitel inhaltlich hinter der Quelle zurückliegt. Der wahrscheinlichere
 *    Schaden ist die stille inhaltliche Drift — ein Kapitel, das eine App
 *    beschreibt, die es nicht mehr gibt.
 *  - Der Quellen-Abgleich läuft nur, wo die Quelle liegt (KZ-Box). Der
 *    Aregoland-Server, auf dem der Deploy baut, hat kein /root/kz — dort
 *    überspringt er sich, sagt das aber laut im Lauf. Im CI-Gate steht er
 *    bewusst nicht: dort könnte er nur skippen und falsche Sicherheit geben.
 *    Gedeckt ist der Weg stattdessen prozessual (Regel in Agenten/CEO.md:
 *    Kapitel anlegen/ändern → im selben Zug Spiegel-Schritt an den Developer).
 */

const SRC_DIR = process.env.BEDIENUNG_SRC ?? '/root/kz/Doku/Bedienung';
const DST_DIR = path.resolve(import.meta.dirname, '..', 'public', 'bedienung');
const TAGEBUCH = '12 Tagebuch Bedienung.md';

async function openBedienung(page: Page): Promise<void> {
  await page.goto('/');
  // Erst warten, bis die App wirklich steht, DANN das Alter setzen. Die alten
  // festen 800 ms trugen nur bei warmem Vite: war die App noch nicht so weit,
  // legte der Start danach seinen eigenen (unbestätigten) Alters-Eintrag über
  // den gesetzten, die Willkommen-Schicht deckte die Oberfläche zu, und der
  // Klick aufs Kopf-Menü lief in einen Zeitüberlauf — bei einzeln gestarteten
  // Tests reproduzierbar rot, obwohl an der Bedienung nichts fehlte.
  await page.waitForSelector('[data-testid="dashboard-tile-diary"]', { timeout: 30_000 });
  await page.evaluate(() => {
    localStorage.setItem(
      'aregoland_fsk',
      JSON.stringify({
        level: 18,
        verified: true,
        verifiedAt: new Date().toISOString(),
        method: 'eudi',
        eudiHash: 'bedienung-tagebuch-test',
      }),
    );
  });
  await page.reload();
  await page.waitForSelector('[data-testid="dashboard-tile-diary"]', { timeout: 15_000 });

  // Kopf-Menü (Profil-Avatar) → Hilfe → Bedienung
  await page.click('[aria-label="Menü"]');
  await page.getByText('Hilfe', { exact: true }).click();
  await page.getByText('Bedienung', { exact: true }).click();
  await page.waitForSelector('[aria-label="In der Bedienungsanleitung suchen …"]', {
    timeout: 15_000,
  });
}

test('Tagebuch-Kapitel steht in der Bedienungs-Liste und lässt sich lesen', async ({ page }) => {
  await openBedienung(page);

  // In der Liste sichtbar …
  const eintrag = page.getByRole('button', { name: 'Tagebuch', exact: true });
  await expect(eintrag).toBeVisible();

  // … und öffnet den Text.
  await eintrag.click();
  await expect(page.getByRole('heading', { name: 'Tagebuch', level: 1 })).toBeVisible();
  await expect(page.getByText('Was ist das?')).toBeVisible();
  await expect(page.getByText('Häufige Fragen')).toBeVisible();
});

test('Bedienungs-Suche findet das Tagebuch am Text, nicht nur am Titel', async ({ page }) => {
  await openBedienung(page);

  // „Stimmung" steht NICHT im Titel „Tagebuch", nur im Text — der Treffer
  // beweist also, dass der Text des Kapitels mitgebündelt wurde.
  await page.fill('[aria-label="In der Bedienungsanleitung suchen …"]', 'Stimmung');
  await expect(page.getByRole('button', { name: 'Tagebuch', exact: true })).toBeVisible();

  // Gegenprobe, sonst ist die Zusicherung oben wertlos: bei leerer ODER kaputter
  // Suche stünden ohnehin ALLE Kapitel da (BedienungTab: `if (!q) return alle`),
  // Tagebuch wäre auch dann sichtbar. „Wolke" enthält „Stimmung" nirgends und
  // muss darum verschwinden — erst das zeigt, dass wirklich gefiltert wurde.
  await expect(page.getByRole('button', { name: 'Wolke', exact: true })).toBeHidden();
});

test('die App-Kopie der Bedienung ist deckungsgleich mit der KZ-Doku', async () => {
  // Übersprungen darf sein — still übersprungen nicht. Ein Test, der ohne ein
  // Wort durchrutscht, sieht aus wie ein Netz und ist keins. Darum sagt er
  // laut im Lauf, dass er NICHT geprüft hat.
  if (!existsSync(SRC_DIR)) {
    const hinweis =
      `ACHTUNG: Der Abgleich Bedienungs-Doku → App wurde NICHT geprüft. ` +
      `Die Quelle ${SRC_DIR} liegt hier nicht (nur auf der KZ-Box). ` +
      `Ob ein Kapitel in der App fehlt, weiß dieser Lauf also nicht — ` +
      `auf der KZ-Box laufen lassen: npx playwright test tests/bedienung-tagebuch.spec.ts`;
    console.warn(`\n⚠️  ${hinweis}\n`);
    test.info().annotations.push({ type: 'nicht geprüft', description: hinweis });
    test.skip();
  }

  const quelle = readdirSync(SRC_DIR).filter((f) => f.endsWith('.md'));
  const app = readdirSync(DST_DIR).filter((f) => f.endsWith('.md'));

  // Erst die groben Löcher: ein Kapitel fehlt ganz (der Tagebuch-Fall).
  const fehlend = quelle.filter((f) => !app.includes(f));
  expect(
    fehlend,
    `Kapitel fehlen in public/bedienung — spiegeln mit: node scripts/sync-bedienung.mjs --apply`,
  ).toEqual([]);

  // Dann der eigentliche Punkt: gleicher Name heißt noch nicht gleicher Text.
  // Byte-genau ist hier die richtige Latte, nicht zu streng: sync-bedienung.mjs
  // kopiert roh (kein Normalisieren, keine Zeilenenden-Wandlung), beide Repos
  // liegen auf derselben Linux-Box. Was das Skript herstellt, prüft der Test.
  const abweichend = quelle.filter(
    (f) =>
      app.includes(f) &&
      readFileSync(path.join(SRC_DIR, f), 'utf-8') !==
        readFileSync(path.join(DST_DIR, f), 'utf-8'),
  );
  expect(
    abweichend,
    `Text weicht von der KZ-Doku ab (App-Kopie veraltet) — spiegeln mit: node scripts/sync-bedienung.mjs --apply`,
  ).toEqual([]);

  // Das Tagebuch nochmal einzeln — es ist der Anlass, und ein eigener Fehlschlag
  // hier zeigt sofort, dass genau dieses Kapitel gemeint ist.
  expect(readFileSync(path.join(DST_DIR, TAGEBUCH), 'utf-8')).toBe(
    readFileSync(path.join(SRC_DIR, TAGEBUCH), 'utf-8'),
  );
});
