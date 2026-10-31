/**
 * Abstimmungen go only to the people ticked in „Abstimmung zuweisen" (4115t,
 * card 11 11.13) — the new poll and every vote sent on after it.
 *
 * Runs as:  npx playwright test tests/kreis-zielgruppe-abstimmung.spec.ts
 */
import { test, expect } from '@playwright/test';
import { CARO, onlyChosen, zuweisen, sends } from './kreis-zielgruppe.helpers';

test('Abstimmung: nur an die Ausgewählten, auch meine Stimme', async ({ page }) => {
  const blatt = await zuweisen(page, 'Neue Abstimmung', 'Abstimmung zuweisen', ['Caro Delfs']);
  await blatt.getByPlaceholder('Frage (z. B. Wann treffen wir uns?)').fill('Wann wandern wir?');
  const opts = blatt.getByPlaceholder('Option', { exact: true });
  await opts.nth(0).fill('Samstag');
  await opts.nth(1).fill('Sonntag');
  await blatt.getByRole('button', { name: 'Abstimmung anlegen' }).click();
  await expect.poll(async () => (await sends(page, 'poll')).length).toBe(1);
  const [first] = await sends(page, 'poll');
  onlyChosen(first);
  expect(first.audience).not.toContain(CARO);

  await page.locator('#zielgruppe-host').getByRole('radio', { name: /^Samstag/ }).click();
  await expect.poll(async () => (await sends(page, 'poll')).length).toBe(2);
  const vote = (await sends(page, 'poll'))[1];
  expect(vote.id).toBe(first.id);
  onlyChosen(vote);
});

test('Alle angehakt: die Abstimmung gehört der ganzen Gruppe', async ({ page }) => {
  const blatt = await zuweisen(page, 'Neue Abstimmung', 'Abstimmung zuweisen', []);
  await blatt.getByPlaceholder('Frage (z. B. Wann treffen wir uns?)').fill('Wer kommt mit?');
  const opts = blatt.getByPlaceholder('Option', { exact: true });
  await opts.nth(0).fill('Ja');
  await opts.nth(1).fill('Nein');
  await blatt.getByRole('button', { name: 'Abstimmung anlegen' }).click();
  await expect.poll(async () => (await sends(page, 'poll')).length).toBe(1);
  const [first] = await sends(page, 'poll');
  // No audience stored: a member who joins later gets its updates too.
  expect(first.audience).toBeNull();
  expect(first.to).toContain(CARO);
});
