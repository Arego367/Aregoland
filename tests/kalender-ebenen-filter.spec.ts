import { test, expect, type Page } from '@playwright/test';

/**
 * Ein Lese-Weg löscht nichts (5 Day Module.md 5.54).
 *
 * Die Verwalter-Liste engt den Kalender eines Kindes ein. Früher schrieb der
 * Kalender-Schirm das eingeengte Ergebnis beim bloßen Ansehen in den Speicher:
 * die Ebenen-Einträge der ausgeblendeten Häuser samt Sichtbarkeits- und
 * Farbwahl des Kindes waren weg, und nach dem Aufheben kamen die Häuser als
 * neu und unsichtbar zurück. Hier wird eingeklagt, dass der Filter nur die
 * ANZEIGE trifft und die Wahl nach dem Aufheben unverändert wieder da ist.
 *
 * Läuft am echt gerenderten Bauteil über die baseURL gegen den Dev-Server
 * DIESES Arbeitsordners (playwright.config.ts + assert-own-dev-server.ts).
 */

const MOUNT = '/tests/kalender-ebenen-filter.mount.ts';

type Mod = Record<string, (...a: unknown[]) => unknown>;

async function call(page: Page, name: string, ...args: unknown[]): Promise<unknown> {
  return page.evaluate(
    async ({ path, name, args }) => {
      let m: Mod;
      try {
        m = (await import(path)) as unknown as Mod;
      } catch (e) {
        throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
      }
      return await m[name](...args);
    },
    { path: MOUNT, name, args },
  );
}

/** Die Wochenansicht zeigt Haus-Termine; die Tagesansicht (Vorgabe) nur eigene. */
async function openDays(page: Page): Promise<void> {
  await page.getByRole('tab', { name: 'Woche', exact: true }).click();
}

const STORED = [
  { spaceId: 'sp-1', spaceName: 'Schulklasse 4b', color: 'blue', colorOverride: 'green', visible: true, updatedAt: '2026-09-01T08:00:00.000Z' },
  { spaceId: 'sp-2', spaceName: 'Fussball Jugend', color: 'orange', colorOverride: 'red', visible: false, updatedAt: '2026-09-01T08:00:00.000Z' },
];

test('Kalender: Ansehen unter Verwalter-Liste lässt die Ebenen-Einträge liegen', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountCalendar', ['fremd-1']);
  await openDays(page);

  // Ausgeblendet: der Termin des sichtbaren Hauses erscheint nicht …
  await page.waitForTimeout(500);
  await expect(page.getByText('Elternabend')).toHaveCount(0);
  // … und der Speicher trägt beide Einträge unverändert.
  expect(await call(page, 'readLayers')).toEqual(STORED);

  // Ein Haus freigegeben: sein Termin erscheint in der eigenen Wahl, der
  // Speicher bleibt gleich.
  await call(page, 'allowOnly', ['sp-1']);
  await expect(page.getByText('Elternabend').first()).toBeVisible();
  expect(await call(page, 'readLayers')).toEqual(STORED);

  // Wieder eingeengt, dann ganz aufgehoben: der Termin ist zurück, die Wahl
  // des Kindes (sichtbar/aus, eigene Farben) steht unverändert da.
  await call(page, 'allowOnly', ['fremd-1']);
  await expect(page.getByText('Elternabend')).toHaveCount(0);
  await call(page, 'liftFilter');
  await expect(page.getByText('Elternabend').first()).toBeVisible();
  // Das ausgeschaltete Haus bleibt aus — seine Wahl ist nicht zurückgesetzt.
  await expect(page.getByText('Training')).toHaveCount(0);
  expect(await call(page, 'readLayers')).toEqual(STORED);
});

test('Gegenprobe ohne Verwalter-Liste: Termin sichtbar, Speicher gleich', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountCalendar', null);
  await openDays(page);
  await expect(page.getByText('Elternabend').first()).toBeVisible();
  expect(await call(page, 'readLayers')).toEqual(STORED);
});

test('Einstellungen: ausgeblendete Häuser fehlen in der Liste, der Speicher nicht', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountSettings', ['sp-1']);
  await page.getByRole('button', { name: /Haus-Termine im Alltag/ }).click();
  await expect(page.getByText('Schulklasse 4b').first()).toBeVisible();
  // Die Zeile fehlt — der Name selbst darf stehen: seit 1774 nennt der Grund
  // über der Liste genau das ausgeblendete Haus.
  await expect(page.getByRole('switch', { name: /Fussball Jugend/ })).toHaveCount(0);

  // Aufgehoben: beide stehen wieder da, mit der Wahl des Kindes.
  await call(page, 'liftFilter');
  await expect(page.getByText('Fussball Jugend').first()).toBeVisible();
  const fussball = page.getByRole('switch', { name: /Fussball Jugend/ });
  await expect(fussball).not.toBeChecked();
  const schule = page.getByRole('switch', { name: /Schulklasse 4b/ });
  await expect(schule).toBeChecked();
  expect(await call(page, 'readLayers')).toEqual(STORED);
});
