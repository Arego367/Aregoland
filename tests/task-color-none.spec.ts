import { test, expect, type Page } from '@playwright/test';

/**
 * „Keine Farbe" ist eine eigene Wahl neben den Farb-Flecken (5.40, 2847).
 *
 * Bis 2847 fiel die leere Farbe einer neuen Aufgabe in der Farb-Auswahl auf
 * Blau zurueck (`toPaletteTone("")`) — Blau stand gewaehlt UND „Keine Farbe"
 * gedrueckt, zwei Wahlen in einer Einzel-Wahl. Gemessen wird am echten
 * Editor, was Sprachausgabe und Auge lesen: `aria-checked` der Flecken und
 * `aria-pressed` des Knopfs.
 *
 * Seit 4390 steht die Farbe in der Karte „Weitere Angaben" — die Karte wird
 * zuerst geoeffnet.
 *
 * Faelle: `task-color-none.mount.ts`.
 */

const MOUNT = '/tests/task-color-none.mount.ts';

interface MountModule {
  mountCase: (caseId: string, dark: boolean) => Promise<void>;
}

async function mount(page: Page, fall: string): Promise<void> {
  await page.goto('/');
  await page.evaluate(
    async ({ modul, id }) => {
      const m = (await import(modul)) as MountModule;
      await m.mountCase(id, false);
    },
    { modul: MOUNT, id: fall },
  );
  await page.getByRole('button', { name: /^Weitere Angaben/ }).click({ timeout: 10_000 });
  await expect(page.getByRole('radiogroup', { name: 'Farbe' })).toBeVisible({ timeout: 10_000 });
}

const gruppe = (page: Page) => page.getByRole('radiogroup', { name: 'Farbe' });
const keineFarbe = (page: Page) => page.getByRole('button', { name: 'Keine Farbe', exact: true });

test('Neue Aufgabe: nur „Keine Farbe" gewaehlt, kein Fleck', async ({ page }) => {
  await mount(page, 'neu');
  await expect(gruppe(page).locator('[role="radio"][aria-checked="true"]')).toHaveCount(0);
  await expect(keineFarbe(page)).toHaveAttribute('aria-pressed', 'true');
  // Die Gruppe bleibt mit der Tastatur erreichbar: der erste Fleck ist tabbar.
  await expect(gruppe(page).locator('[role="radio"][tabindex="0"]')).toHaveCount(1);

  await gruppe(page).getByRole('radio', { name: 'Blau', exact: true }).click();
  await expect(gruppe(page).getByRole('radio', { name: 'Blau', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(keineFarbe(page)).toHaveAttribute('aria-pressed', 'false');
});

test('Aufgabe mit Farbe: „Keine Farbe" nimmt den Fleck zurueck', async ({ page }) => {
  await mount(page, 'gruen');
  await expect(gruppe(page).locator('[role="radio"][aria-checked="true"]')).toHaveCount(1);
  await expect(gruppe(page).getByRole('radio', { name: 'Grün', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(keineFarbe(page)).toHaveAttribute('aria-pressed', 'false');

  await keineFarbe(page).click();
  await expect(gruppe(page).locator('[role="radio"][aria-checked="true"]')).toHaveCount(0);
  await expect(keineFarbe(page)).toHaveAttribute('aria-pressed', 'true');
});

// 4319: the task has the colour choice of the whole app — the „+“ opens
// „Farbe wählen“, its preview names the task, „Übernehmen“ sets a free colour
// that then stands in the row (and „Keine Farbe“ is no longer pressed).
test('Aufgabe: „+“ öffnet „Farbe wählen“ mit dem Aufgaben-Namen, eine freie Farbe kommt in die Reihe', async ({ page }) => {
  await mount(page, 'gruen');
  await page.getByRole('button', { name: 'Mehr Farben' }).click();
  const sheet = page.locator('[data-color-page]'); // 5812: a page (0.1.124), no dialog
  await expect(sheet).toBeVisible({ timeout: 10_000 });
  await expect(sheet).toContainText('Brot holen');
  await sheet.getByLabel('Farbcode').fill('#E8590C');
  await sheet.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(sheet).toBeHidden();
  await expect(gruppe(page).locator('[role="radio"][aria-checked="true"]')).toHaveCount(1);
  await expect(gruppe(page).locator('[role="radio"][aria-checked="true"]')).toContainText('≈');
  await expect(keineFarbe(page)).toHaveAttribute('aria-pressed', 'false');
});
