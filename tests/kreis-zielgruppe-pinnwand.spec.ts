/**
 * Pinnwand goes only to the people ticked in „Pinnwand-Eintrag zuweisen"
 * (4115t, card 11 11.13) — the first send and the removal after it.
 *
 * Runs as:  npx playwright test tests/kreis-zielgruppe-pinnwand.spec.ts
 */
import { test, expect } from '@playwright/test';
import { CARO, onlyChosen, zuweisen, sends } from './kreis-zielgruppe.helpers';

test('Pinnwand: nur an die Ausgewählten, auch das Entfernen', async ({ page }) => {
  const blatt = await zuweisen(page, 'An die Pinnwand', 'Pinnwand-Eintrag zuweisen', ['Caro Delfs']);
  await blatt.getByPlaceholder('Infotext (optional)').fill('Treffpunkt am Parkplatz');
  await blatt.getByRole('button', { name: 'An die Pinnwand' }).click();
  await expect.poll(async () => (await sends(page, 'pinboard')).length).toBe(1);
  const [first] = await sends(page, 'pinboard');
  onlyChosen(first);
  expect(first.audience).not.toContain(CARO);

  await page.locator('#zielgruppe-host').getByRole('button', { name: 'Pinnwand-Eintrag entfernen' }).first().click();
  await expect.poll(async () => (await sends(page, 'pinboard')).length).toBe(2);
  const removal = (await sends(page, 'pinboard'))[1];
  expect(removal.id).toBe(first.id);
  onlyChosen(removal);
});
