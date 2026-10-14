import { test, expect } from '@playwright/test';

/**
 * „Daten auf diesem Gerät löschen" fragt zweimal und geht DANN in den
 * Rettungs-Schritt (0.1.8, 2099b; Aufgabe 3276h).
 *
 * Warum es diesen Test gibt: „Ja" setzt den nächsten Schritt, und im selben
 * Klick schließt sich der Dialog selbst — setzte dieses Schließen den Schritt
 * stumpf auf „nichts", käme der Rettungs-Schritt nie, und niemand sähe es,
 * weil auch nichts gelöscht würde. Gemessen am echten Baustein, ohne Löschen:
 * der Test bricht im Rettungs-Schritt ab.
 */
test('zwei Stufen, dann der Rettungs-Schritt; Abbrechen löscht nichts', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/data-deletion-stages.mount.ts');
    await m.mountDataDeletion();
  });
  await page.getByRole('button', { name: 'Lokal löschen', exact: true }).click();
  const dlg = page.getByRole('alertdialog');
  await expect(dlg).toContainText('Daten auf diesem Gerät wirklich löschen?');
  await dlg.getByRole('button', { name: 'Auf diesem Gerät löschen', exact: true }).click();
  await expect(dlg).toContainText('Bist du sicher?');
  await dlg.getByRole('button', { name: 'Ja, auf diesem Gerät löschen', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toContainText('Vorher noch etwas sichern?');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
});
