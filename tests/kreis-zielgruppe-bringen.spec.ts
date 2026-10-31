/**
 * „Wer bringt was" goes only to the people ticked in „„Wer bringt was“
 * zuweisen" (4115t, card 11 11.13) — the new list and every claim after it.
 *
 * Runs as:  npx playwright test tests/kreis-zielgruppe-bringen.spec.ts
 */
import { test, expect } from '@playwright/test';
import { CARO, onlyChosen, zuweisen, sends } from './kreis-zielgruppe.helpers';

test('Wer bringt was: nur an die Ausgewählten, auch mein „Ich bring\'s"', async ({ page }) => {
  const blatt = await zuweisen(page, 'Wer bringt was', '„Wer bringt was“ zuweisen', ['Caro Delfs']);
  await blatt.getByPlaceholder('Titel (z. B. Grillfest)').fill('Picknick');
  await blatt.getByPlaceholder('Posten (z. B. Salat)').first().fill('Brot');
  await blatt.getByRole('button', { name: 'Liste anlegen' }).click();
  await expect.poll(async () => (await sends(page, 'bring')).length).toBe(1);
  const [first] = await sends(page, 'bring');
  onlyChosen(first);
  expect(first.audience).not.toContain(CARO);

  await page.locator('#zielgruppe-host').getByRole('button', { name: "Ich bring's" }).first().click();
  await expect.poll(async () => (await sends(page, 'bring')).length).toBe(2);
  const claim = (await sends(page, 'bring'))[1];
  expect(claim.id).toBe(first.id);
  onlyChosen(claim);
});
