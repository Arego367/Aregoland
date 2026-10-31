/**
 * „Essen" goes only to the people ticked in „Essen-Angebot zuweisen" (4115t,
 * card 11 11.13) — the new offer, a change to it (which keeps the audience it
 * was made with), and „Ich ess mit".
 *
 * Runs as:  npx playwright test tests/kreis-zielgruppe-essen.spec.ts
 */
import { test, expect } from '@playwright/test';
import { CARO, onlyChosen, zuweisen, sends } from './kreis-zielgruppe.helpers';

test('Essen: nur an die Ausgewählten, auch Ändern und Mitessen', async ({ page }) => {
  const blatt = await zuweisen(page, 'Essen anbieten', 'Essen-Angebot zuweisen', ['Caro Delfs']);
  await blatt.getByPlaceholder('z. B. Pizza bestellen').fill('Pizza');
  await blatt.getByRole('button', { name: 'Anbieten' }).click();
  await expect.poll(async () => (await sends(page, 'food')).length).toBe(1);
  const [first] = await sends(page, 'food');
  onlyChosen(first);
  expect(first.audience).not.toContain(CARO);

  const host = page.locator('#zielgruppe-host');
  await host.getByRole('button', { name: 'Ändern' }).first().click();
  const edit = page.getByRole('dialog', { name: 'Angebot ändern' });
  await edit.getByPlaceholder('z. B. Pizza bestellen').fill('Pizza Margherita');
  await edit.getByRole('button', { name: 'Speichern' }).click();
  await expect.poll(async () => (await sends(page, 'food')).length).toBe(2);
  const change = (await sends(page, 'food'))[1];
  expect(change.id).toBe(first.id);
  expect(change.audience).toEqual(first.audience);
  onlyChosen(change);

  await host.getByRole('button', { name: 'Ich ess mit' }).first().click();
  await expect.poll(async () => (await sends(page, 'food')).length).toBe(3);
  onlyChosen((await sends(page, 'food'))[2]);
});
