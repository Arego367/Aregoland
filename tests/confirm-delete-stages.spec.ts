import { test, expect, type Page } from '@playwright/test';

/**
 * Löschen fragt zweimal, und die Knöpfe tauschen den Platz (0.1.8, Aufgabe 3276).
 *
 * Warum es diesen Test gibt: die Zusage „ein versehentlicher Doppel-Tipp bricht
 * ab" hängt an Bildpunkten, nicht an Logik. Rückt der untere Knopf beim Wechsel
 * auch nur um eine Zeile, trifft der zweite Tipp „Ja, löschen" statt
 * „Abbrechen". Geprüft wird darum am echten `ConfirmDialog` im Browser:
 *   - „Löschen" löscht nicht, es dreht dasselbe Fenster auf „Bist du sicher?"
 *   - der zweite Knopf steht in beiden Stufen auf derselben Box (Handy und breit),
 *     auch wenn der Text der ersten Stufe viel länger ist
 *   - ein Doppel-Klick auf „Löschen" bricht ab, nichts ist gelöscht
 *   - der Fokus steht danach auf „Abbrechen"; Enter bricht ab
 *   - „Ja, löschen" löscht genau einmal; neues Öffnen beginnt wieder auf Stufe 1
 *   - mit `closeOnConfirm={false}` bleibt er nach einem Fehler offen und zeigt ihn
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

async function mount(page: Page, longText = false, failing = false): Promise<void> {
  await page.goto('/');
  await page.evaluate(async ([long, fail]) => {
    const m = await import('/tests/confirm-delete-stages.mount.ts');
    await m.mountConfirmDeleteStages(long, fail);
  }, [longText, failing] as const);
  await page.getByRole('alertdialog').waitFor();
}

const dialog = (page: Page) => page.getByRole('alertdialog');
const button = (page: Page, name: string) => dialog(page).getByRole('button', { name, exact: true });

for (const viewport of [{ width: 390, height: 800 }, { width: 1200, height: 800 }]) {
  for (const longText of [false, true]) {
    test(`Platztausch an derselben Box (${viewport.width}px, ${longText ? 'langer' : 'kurzer'} Text)`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await mount(page, longText);
      // Das Öffnen zoomt herein (zoom-in-95) — erst nach dem Ende messen.
      await page.waitForTimeout(400);
      const before = await button(page, 'Löschen').boundingBox();
      const cardBefore = await dialog(page).boundingBox();
      await button(page, 'Löschen').click();
      await expect(dialog(page)).toContainText('Bist du sicher?');
      await expect(page.getByTestId('deleted')).toHaveText('0');
      const after = await button(page, 'Abbrechen').boundingBox();
      const cardAfter = await dialog(page).boundingBox();
      expect(after).toEqual(before);
      expect(cardAfter).toEqual(cardBefore);
      await expect(button(page, 'Ja, löschen')).toBeVisible();
    });
  }
}

test('Doppel-Klick auf „Löschen" bricht ab', async ({ page }) => {
  await mount(page);
  await button(page, 'Löschen').dblclick();
  await expect(page.getByTestId('dialog-state')).toHaveText('zu');
  await expect(page.getByTestId('deleted')).toHaveText('0');
});

test('Fokus steht auf „Abbrechen", Enter bricht ab', async ({ page }) => {
  await mount(page);
  await button(page, 'Löschen').focus();
  await page.keyboard.press('Enter');
  await expect(button(page, 'Abbrechen')).toBeFocused();
  await expect(dialog(page).locator('[data-live-region][role="status"]')).toContainText('Bist du sicher?');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('dialog-state')).toHaveText('zu');
  await expect(page.getByTestId('deleted')).toHaveText('0');
});

test('„Ja, löschen" löscht einmal, neues Öffnen beginnt auf Stufe 1', async ({ page }) => {
  await mount(page);
  await button(page, 'Löschen').click();
  await button(page, 'Ja, löschen').click();
  await expect(page.getByTestId('deleted')).toHaveText('1');
  await expect(page.getByTestId('dialog-state')).toHaveText('zu');
  await page.getByTestId('reopen').click();
  await expect(button(page, 'Löschen')).toBeVisible();
  await expect(dialog(page)).toContainText('Liste löschen?');
});

test('closeOnConfirm=false: ein gescheitertes Löschen lässt den Dialog offen und sagt es', async ({ page }) => {
  await mount(page, false, true);
  await button(page, 'Löschen').click();
  await button(page, 'Ja, löschen').click();
  await expect(page.getByTestId('dialog-state')).toHaveText('offen');
  await expect(dialog(page).getByRole('alert')).toHaveText('Das Löschen hat nicht geklappt.');
  await expect(button(page, 'Abbrechen')).toBeVisible();
});
