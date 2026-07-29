import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Die kleinen Bausteine aus `0 App Modul.md`: Schildchen (0.1.39), Pfadleiste
 * (0.1.40), Fortschrittsbalken (0.1.41) und Farb-Auswahl (0.1.42). Sie lösen
 * die überall einzeln zusammengesetzten Mini-Pillen, Ordner-Ketten, Balken und
 * den nativen Farbwähler ab.
 *
 * Warum es diesen Test gibt: Diese vier tragen ihre Bedeutung zu einem großen
 * Teil über Farbe und Position — genau das, was ein Screenreader nicht sieht
 * und was am Code niemandem auffällt. Ob der Zähler wirklich in Worten lesbar
 * ist, ob die Pfadleiste bei Enge kürzt statt über den Rand zu schieben, ob der
 * Balken seinen Stand meldet und ob die Farb-Auswahl mehr ist als acht bunte
 * Kreise, sieht man erst im echten DOM.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

const HOST = '#small-parts-test-host';

async function mount(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/small-parts.mount.ts');
    await m.mountSmallParts();
  });
  await page.locator(HOST).getByText('FSK 12').waitFor();
}

/** Was der Nutzer wirklich ausgelöst hat (Aufrufe, nicht Anzeige). */
async function fired(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const m = await import('/tests/small-parts.mount.ts');
    return m.readFired();
  });
}

test.describe('Schildchen (0.1.39)', () => {
  test('das Merkmal trägt sein Wort, der Zähler seine Zahl in Worten', async ({ page }) => {
    await mount(page);
    await expect(page.locator(HOST)).toContainText('FSK 12');
    await expect(page.locator(HOST)).toContainText('Verwalter');

    // Der Zähler zeigt nur eine Ziffer — ohne Namen wäre für eine Sprachausgabe
    // nicht zu erraten, wovon er 3 meint (0.3).
    const unread = page.locator(HOST).getByLabel('3 ungelesen');
    await expect(unread).toBeVisible();
    await expect(unread).toHaveText('3');
  });

  test('der Zähler kappt die Anzeige, nicht den vorgelesenen Stand', async ({ page }) => {
    await mount(page);
    const many = page.locator(HOST).getByLabel('128 offene Anfragen');
    // Angezeigt „99+", vorgelesen die echte Zahl.
    await expect(many).toHaveText('99+');
  });

  test('ein Zähler auf 0 rendert gar nichts', async ({ page }) => {
    await mount(page);
    // Eine leere Blase ist keine Information, sondern ein Fleck.
    await expect(page.locator(HOST).getByLabel('nichts ungelesen')).toHaveCount(0);
  });

  test('das Entfernen-Kreuz ist benannt, ≥ 44×44 px und nimmt das Schildchen weg', async ({
    page,
  }) => {
    await mount(page);
    const cross = page.getByRole('button', { name: 'Schlagwort Urlaub entfernen' });

    const box = await stableBoundingBox(cross);
    expect(box.width, 'Entfernen-Kreuz unter 44 px breit').toBeGreaterThanOrEqual(44);
    expect(box.height, 'Entfernen-Kreuz unter 44 px hoch').toBeGreaterThanOrEqual(44);

    await cross.click();
    expect(await fired(page)).toEqual(['tag-weg:Urlaub']);
    await expect(page.locator(HOST).getByText('Urlaub', { exact: true })).toHaveCount(0);
    await expect(page.locator(HOST), 'das falsche Schildchen ist weg').toContainText('Rezept');
  });
});

test.describe('Pfadleiste (0.1.40)', () => {
  const wide = (page: Page) => page.locator('#crumb-wide');
  const narrow = (page: Page) => page.locator('#crumb-narrow');

  test('führt zurück, aber der aktuelle Ort ist kein Knopf', async ({ page }) => {
    await mount(page);

    // Der letzte Eintrag ist der Ort, auf dem man steht — ein Knopf, der einen
    // dorthin bringt, wo man schon ist, ist eine Falle.
    await expect(wide(page).getByRole('button', { name: 'Fjorde' })).toHaveCount(0);
    await expect(wide(page).locator('[aria-current="page"]')).toHaveText('Fjorde');

    await wide(page).getByRole('button', { name: 'Bilder' }).click();
    expect(await fired(page), 'die Stufe meldet die falsche Stelle').toEqual(['pfad-breit:1']);
  });

  test('mit Platz steht die ganze Kette da', async ({ page }) => {
    await mount(page);
    for (const name of ['Wolke', 'Bilder', 'Urlaub 2026', 'Norwegen']) {
      await expect(wide(page).getByRole('button', { name })).toBeVisible();
    }
  });

  test('bei Enge kürzt sie von links — statt umzubrechen oder über den Rand zu schieben', async ({
    page,
  }) => {
    await mount(page);
    const nav = narrow(page).getByRole('navigation');

    // Erste Stufe + „…" + die letzten beiden: die Mitte fällt weg.
    await expect(narrow(page).getByRole('button', { name: 'Wolke' })).toBeVisible();
    await expect(narrow(page).getByRole('button', { name: 'Norwegen' })).toBeVisible();
    await expect(narrow(page).locator('[aria-current="page"]')).toHaveText('Fjorde');
    await expect(
      narrow(page).getByRole('button', { name: 'Bilder' }),
      'die Mitte steht noch als Knopf da',
    ).toHaveCount(0);
    await expect(nav).toContainText('…');

    // Die ausgelassenen Stufen bleiben für die Sprachausgabe lesbar.
    await expect(nav).toContainText('Bilder, Urlaub 2026');

    const size = await nav.evaluate((el) => ({
      scroll: el.scrollWidth,
      client: el.clientWidth,
      height: el.getBoundingClientRect().height,
    }));
    expect(size.scroll, 'die Leiste schiebt über den Rand').toBeLessThanOrEqual(size.client + 1);
    expect(size.height, 'die Leiste ist umgebrochen').toBeLessThan(70);
  });

  test('jede Stufe ist mindestens 44 px hoch', async ({ page }) => {
    await mount(page);
    const box = await stableBoundingBox(wide(page).getByRole('button', { name: 'Wolke' }));
    expect(box.height, 'Stufe unter 44 px hoch').toBeGreaterThanOrEqual(44);
  });
});
