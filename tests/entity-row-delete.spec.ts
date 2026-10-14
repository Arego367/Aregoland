import { test, expect, type Page } from '@playwright/test';

/**
 * Die Lösch-Frage einer `EntityManagerRow` (0.1.8, Aufgabe 3276k; 1292).
 *
 * Seit 3276 öffnet der Mülleimer einer Verwalten-Zeile die zweistufige Frage
 * statt 3 s scharf zu stehen. Dass die Frage offen ist, hängt weiter an der
 * Kennung des Eintrags und nicht am Leben der Zeile: baut der Abgleich die
 * Zeile neu auf (1292 gemessen: Rolle kommt herein, Mitglied fehlt 80 ms),
 * steht die Frage wieder da — und beginnt bei Stufe 1, der sicheren Richtung.
 * Geprüft am echten Baustein:
 *   - ein Druck auf den Mülleimer löscht nichts, erst „Ja, entfernen"
 *   - ein Neuaufbau der Zeile lässt die Frage offen
 *   - „Abbrechen" schließt, nichts ist gelöscht
 */

async function mount(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/entity-row-delete.mount.ts');
    await m.mountEntityRowDelete();
  });
  await page.getByText('Spaghetti').waitFor();
}

const dialog = (page: Page) => page.getByRole('alertdialog');

test('Mülleimer fragt zweimal, „Ja, entfernen" löscht einmal', async ({ page }) => {
  await mount(page);
  await page.getByRole('button', { name: 'Entfernen', exact: true }).click();
  await expect(dialog(page)).toContainText('Rezept „Spaghetti“ löschen?');
  await expect(page.getByTestId('deleted')).toHaveText('0');
  await dialog(page).getByRole('button', { name: 'Entfernen', exact: true }).click();
  await expect(dialog(page)).toContainText('„Spaghetti“ ist danach aus deinem Kochbuch weg.');
  await dialog(page).getByRole('button', { name: 'Ja, entfernen', exact: true }).click();
  await expect(page.getByTestId('deleted')).toHaveText('1');
});

test('1292: ein Neuaufbau der Zeile lässt die Frage offen, Abbrechen löscht nichts', async ({ page }) => {
  await mount(page);
  await page.getByRole('button', { name: 'Entfernen', exact: true }).click();
  await expect(dialog(page)).toBeVisible();
  await page.evaluate(() => (document.querySelector('[data-testid="rebuild"]') as HTMLButtonElement).click());
  await page.waitForTimeout(400);
  await expect(dialog(page)).toContainText('Rezept „Spaghetti“ löschen?');
  await dialog(page).getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByTestId('deleted')).toHaveText('0');
});
