import { test, expect, type Page } from '@playwright/test';

/**
 * Ersatz-Block einer Zeitblock-Unterbrechung in der Tages-Ansicht
 * (5 Alltag Modul.md 5.10.3 + 5.2, Deckblatt 1064).
 *
 * Vorher ließ eine Unterbrechung nur ein Loch: „ich habe meine Arbeitszeit
 * pausiert weil ich Urlaub habe und da ist jetzt nichts, ich würde aber gerne
 * auch andere Sachen da eintragen" (Aras). Jetzt darf an ihre Stelle ein
 * anderer Block treten. Geprüft wird das am echt gerenderten Tagesraster —
 * die Rechnung dahinter prüft `tests/block-substitute.smoke.mjs`:
 *
 *   • Am Unterbrechungs-Tag steht das Band des ERSATZES (Name + Farbe),
 *     nicht des Originals — und zwar **im Fenster des Originals**: gemessen
 *     gegen die Nachbar-Tage, an denen der Original-Block steht. Käme das
 *     Fenster vom Ersatz, wäre das Band kürzer und läge woanders.
 *   • Seine Regeln gelten: der unterbrechbare Ersatz macht die Zeit anklickbar,
 *     die das nicht-unterbrechbare Original sperrt. Genau darum geht es Aras.
 *     Gemessen wird das seit 1251 an der WIRKUNG eines Tipps statt an der
 *     Existenz eines Knopfes: das Raster trägt keine 48 Halbstunden-Knöpfe mehr
 *     (124 x 12 px waren kein Tap-Ziel, R5), sondern EINE Tipp-Fläche je Spalte.
 *   • Ohne Ersatz bleibt alles wie vorher: kein Band, der Tag ist frei.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

/** Mittwoch der geprüften Woche — die Ansicht zeigt Mi/Do/Fr nebeneinander. */
const MITTWOCH = '2026-08-12T09:00:00';
/** Nur der Donnerstag ist unterbrochen — Mi und Fr bleiben Vergleichs-Tage. */
const DONNERSTAG = '2026-08-13';
/** Derselbe Mittwoch als Datum-Zeichenkette — wählt seine Spalte im Raster. */
const MITTWOCH_TAG = '2026-08-12';

const ARBEIT = {
  id: 'tb-work',
  name: 'Arbeit',
  daysOfWeek: [0, 1, 2, 3, 4],
  startTime: '08:00',
  endTime: '17:00',
  isInterruptible: false,
  priority: 0,
  color: 'blue',
  blockType: 'work',
};

/** Reiner Ersatz-Block: eigene Wochentage hat er nicht, eigene Zeiten zählen nicht. */
const URLAUB = {
  id: 'tb-vac',
  name: 'Urlaub',
  daysOfWeek: [] as number[],
  startTime: '09:00',
  endTime: '12:00',
  isInterruptible: true,
  priority: 1,
  color: 'green',
  blockType: 'leisure',
};

function blocksMit(substituteBlockId?: string) {
  return [
    {
      ...ARBEIT,
      exceptions: [{ id: 'exc-1', startDate: DONNERSTAG, endDate: DONNERSTAG, substituteBlockId }],
    },
    URLAUB,
  ];
}

/** Angemeldete App mit geseedeten Zeitblöcken, offen in der Tage-Ansicht. */
async function openTage(page: Page, blocks: unknown[]): Promise<void> {
  await page.clock.setFixedTime(new Date(MITTWOCH));
  await page.route('**/identity/check-name', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }),
  );
  await page.route('**/identity/revocation-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }),
  );
  // 1159: Die Fern-Stilllegung fragt an denselben Kontakt-Momenten ihren eigenen
  // Briefkasten ab. Ohne Attrappe daneben laeuft sie in denselben 404 wie der
  // Widerruf darueber — den Endpunkt gibt es (POST /identity/suspension-check),
  // nur nicht vor dem Dev-Server. Wer hier eine Attrappe braucht, braucht immer
  // beide.
  await page.route('**/identity/suspension-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }),
  );
  await page.goto('/');
  await page.evaluate(async (b) => {
    // Die echten Funktionen der App statt von Hand geschriebener Einträge.
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Block Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    // TESTPHASE: die Stufe ist heute freie Selbstauskunft (siehe „KZ Inhalt" → EUDI).
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'self' });
    localStorage.setItem('aregoland_calendar_time_blocks', JSON.stringify(b));
  }, blocks);
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-menschen"]', { state: 'visible' });
  await page.getByTestId('dashboard-tile-calendar').click();
  await page.getByRole('tab', { name: 'Tage' }).click();
}

/** Die farbigen Zeitblock-Bänder des Rasters, in Spalten-Reihenfolge. */
function baender(page: Page) {
  return page.locator('div.absolute.end-0.overflow-hidden');
}

/**
 * Tippt in der Spalte `tag` auf die Lage einer vollen Stunde.
 *
 * Die Y-Lage kommt aus dem Arbeits-Band der ERSTEN Spalte (Mittwoch,
 * 08:00–17:00 = neun Stunden): es steht in beiden Fällen dieser Datei und ist
 * damit das Lineal des Rasters. Getippt wird in die Mitte der ersten halben
 * Stunde — dort, wo vor 1251 der Knopf „frei HH:00" lag.
 */
async function tippeAufUhrzeit(page: Page, tag: string, stunde: number): Promise<void> {
  const lineal = await baender(page).nth(0).boundingBox();
  const spalte = await page.locator(`[data-day-col="${tag}"]`).boundingBox();
  expect(lineal).not.toBeNull();
  expect(spalte).not.toBeNull();
  const stundeHoch = lineal!.height / 9;
  await page.mouse.click(
    spalte!.x + spalte!.width / 2,
    lineal!.y + (stunde - 8) * stundeHoch + stundeHoch / 4,
  );
}

test('Unterbrechungs-Tag zeigt den Ersatz im Fenster des Originals', async ({ page }) => {
  await openTage(page, blocksMit('tb-vac'));

  // Drei Spalten, drei Bänder: Mi „Arbeit", Do „Urlaub", Fr „Arbeit".
  await expect(baender(page)).toHaveCount(3);
  await expect(baender(page).nth(0)).toHaveText('Arbeit');
  await expect(baender(page).nth(1)).toHaveText('Urlaub');
  await expect(baender(page).nth(2)).toHaveText('Arbeit');

  // Die Farbe kommt vom Ersatz — die Nachbarn bleiben blau.
  await expect(baender(page).nth(0)).toHaveClass(/bg-icon-blue-soft/);
  await expect(baender(page).nth(1)).toHaveClass(/bg-icon-green-soft/);

  // Und das Fenster kommt vom Original: gleiche Höhe und gleiche Lage wie an
  // den Nachbar-Tagen. Die eigenen Zeiten des Ersatz-Blocks (09:00–12:00 statt
  // 08:00–17:00) ergäben ein deutlich kürzeres, tiefer liegendes Band.
  const boxes = await Promise.all([0, 1, 2].map((i) => baender(page).nth(i).boundingBox()));
  for (const box of boxes) expect(box).not.toBeNull();
  expect(Math.abs(boxes[1]!.y - boxes[0]!.y)).toBeLessThan(1);
  expect(Math.abs(boxes[1]!.height - boxes[0]!.height)).toBeLessThan(1);
  expect(Math.abs(boxes[2]!.height - boxes[0]!.height)).toBeLessThan(1);
});

test('die Regeln des Ersatzes gelten — die Zeit wird wieder anklickbar', async ({ page }) => {
  await openTage(page, blocksMit('tb-vac'));
  await expect(baender(page)).toHaveCount(3);

  // 10:00 liegt an allen drei Tagen mitten im Arbeits-Fenster. Am Mittwoch
  // deckt es das nicht-unterbrechbare Original — ein Tipp dort läuft ins Leere.
  await tippeAufUhrzeit(page, MITTWOCH_TAG, 10);
  // Kurz warten, bevor die Abwesenheit gemessen wird: `toHaveCount(0)` trifft
  // sonst schon zu, bevor eine Maske überhaupt Zeit zum Aufgehen hatte, und
  // ginge auch dann durch, wenn die Sperre gar nicht griffe.
  await page.waitForTimeout(400);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Am Donnerstag steht der unterbrechbare Ersatz: derselbe Tipp öffnet die
  // Anlege-Maske, und zwar auf die getippte Stunde vorbelegt.
  await tippeAufUhrzeit(page, DONNERSTAG, 10);
  const maske = page.getByRole('dialog');
  await expect(maske).toBeVisible();
  await expect(maske.getByRole('textbox', { name: 'Uhrzeit' })).toHaveValue('10:00');
});

test('ohne Ersatz bleibt das Loch — unverändert zum Bestand', async ({ page }) => {
  await openTage(page, blocksMit(undefined));

  // Nur noch Mi und Fr tragen ein Band; der Donnerstag ist leer.
  await expect(baender(page)).toHaveCount(2);
  await expect(baender(page).nth(0)).toHaveText('Arbeit');
  await expect(baender(page).nth(1)).toHaveText('Arbeit');

  // Der leere Tag ist frei anklickbar (kein Block deckt ihn) — das war schon
  // vorher so und bleibt es.
  await tippeAufUhrzeit(page, DONNERSTAG, 10);
  const maske = page.getByRole('dialog');
  await expect(maske).toBeVisible();
  await expect(maske.getByRole('textbox', { name: 'Uhrzeit' })).toHaveValue('10:00');
});
