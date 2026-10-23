import { test, expect, type Page } from '@playwright/test';

/**
 * Tagebuch auf schmalen Fenstern: nichts darf abgeschnitten werden, und es darf
 * keinen waagerechten Querbalken geben.
 *
 * Warum es diese Prüfung gibt: Der Speichern-Knopf der Schreibfeld-Fußzeile ragte
 * über den Rand (bei 320 px um 73 px), der Scroll-Container bekam dadurch einen
 * Querbalken — man las nur noch „Speicher". Gefunden hat das Aras, nicht unsere
 * Prüfungen: die liefen alle auf EINER Breite (390 px) und haben nur Verhalten
 * geprüft, nie die Breite. Enge Stelle ist die Fußzeile, weil Knöpfe bewusst
 * nicht schrumpfen (sonst bräche die Beschriftung um) — sie muss also umbrechen.
 */

const WIDTHS = [320, 360, 390];
const QUICK = '[aria-label="Neuen Tagebuch-Eintrag schreiben"]';
const AREA = '[aria-label="Dein Tagebuch-Eintrag"]';

async function openDiary(page: Page): Promise<void> {
  await page.goto('/');
  // NICHT auf eine feste Frist warten (hier standen 800 ms): der App-Start legt
  // die Identität still an und schreibt danach `initFsk()`. Kommt der Testlauf
  // unter Last, läuft dieser Schreibvorgang ERST NACH dem Setzen unten und
  // überschreibt die gesetzte Stufe wieder — das Konto ist dann unbestätigt, das
  // Onboarding-Overlay bleibt oben und der Klick auf die Kachel landet darauf.
  // Genau so fiel dieser Test in einem Sammellauf um, während er allein grün war.
  // Darum auf den echten Zustand warten statt auf die Uhr.
  await page.waitForFunction(
    () => !!localStorage.getItem('aregoland_identity') && !!localStorage.getItem('aregoland_fsk'),
    null,
    { timeout: 20_000 },
  );
  await page.evaluate(() => {
    localStorage.setItem('aregoland_fsk', JSON.stringify({
      level: 18, verified: true, verifiedAt: new Date().toISOString(),
      method: 'eudi', eudiHash: 'narrow-test',
    }));
  });
  await page.reload();
  await page.waitForSelector('[data-testid="dashboard-tile-diary"]', { timeout: 15_000 });
  await page.click('[data-testid="dashboard-tile-diary"]');
  await page.waitForSelector(QUICK, { timeout: 15_000 });
}

/** Was ragt rechts raus, und wo entsteht ein waagerechter Querbalken? */
async function overflow(page: Page): Promise<{ over: string[]; bars: string[] }> {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const over: string[] = [];
    for (const el of Array.from(document.querySelectorAll('button, input, textarea, img'))) {
      const box = el.getBoundingClientRect();
      if (box.width > 0 && box.right > width + 0.5) {
        const name = (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 24);
        over.push(`${name} (+${Math.round(box.right - width)}px)`);
      }
    }
    const bars: string[] = [];
    for (const el of Array.from(document.querySelectorAll('div'))) {
      if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) {
        const overflowX = getComputedStyle(el).overflowX;
        if (overflowX === 'auto' || overflowX === 'scroll') bars.push(el.className.toString().slice(0, 40));
      }
    }
    return { over, bars };
  });
}

for (const width of WIDTHS) {
  test.describe(`Tagebuch bei ${width} px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test('Schreibfeld passt — auch mit Titel-Zeile und Formatier-Leiste', async ({ page }) => {
      await openDiary(page);
      await page.click(QUICK);
      await page.waitForSelector(AREA, { timeout: 8_000 });
      await page.waitForTimeout(300);

      let seen = await overflow(page);
      expect(seen.over, 'ragt über den Rand').toEqual([]);
      expect(seen.bars, 'waagerechter Querbalken').toEqual([]);

      await page.getByRole('button', { name: 'Titel', exact: true }).click();
      await page.getByRole('button', { name: 'Formatierung anzeigen' }).click();
      await page.waitForTimeout(300);

      seen = await overflow(page);
      expect(seen.over, 'ragt über den Rand (Titel + Formatierung offen)').toEqual([]);
      expect(seen.bars, 'waagerechter Querbalken (Titel + Formatierung offen)').toEqual([]);
    });

    test('Lesen und Bearbeiten passen — Fußzeile trägt dann auch „Löschen"', async ({ page }) => {
      await openDiary(page);
      await page.click(QUICK);
      await page.waitForSelector(AREA, { timeout: 8_000 });
      await page.fill(AREA, 'Schmales Fenster.');
      await page.click('button:has-text("Speichern")');
      await page.waitForTimeout(500);

      await page.locator('[aria-label^="Eintrag von"]').first().click();
      await page.waitForTimeout(400);
      let seen = await overflow(page);
      expect(seen.over, 'Lese-Ansicht ragt über den Rand').toEqual([]);

      await page.click('button:has-text("Bearbeiten")');
      await page.waitForSelector(AREA, { timeout: 8_000 });
      await page.waitForTimeout(300);
      seen = await overflow(page);
      expect(seen.over, 'Bearbeiten-Fußzeile ragt über den Rand').toEqual([]);
      expect(seen.bars, 'waagerechter Querbalken beim Bearbeiten').toEqual([]);
    });
  });
}
