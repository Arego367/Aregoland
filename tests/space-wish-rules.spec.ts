import { test, expect, type Page } from '@playwright/test';
import { waitForAppCss } from './stable-box';

/**
 * „Regeln für Wünsche" (2702, sheet In-Bau/Wuensche-Hausbesitzer-2702.html,
 * card 6.135) at the REALLY rendered section: defaults stand there, a category
 * comes and goes, a number is written when the field is left, „+ Stufe" adds a
 * step that does not overtake, and „Zurücksetzen" appears only while something
 * differs — and brings the defaults back.
 */
const MODUL = '/tests/space-wish-rules.mount.ts';
const host = (page: Page) => page.locator('#rules-host');
const rules = (page: Page) => page.evaluate(async (m) => (await import(/* @vite-ignore */ m)).rulesNow(), MODUL);

test('the founder edits the house rules', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async (m) => (await import(/* @vite-ignore */ m)).mountWishRules(), MODUL);
  await waitForAppCss(page);
  const h = host(page);
  for (const c of ['Allgemein', 'Idee', 'Fehler', 'Sonstiges']) await expect(h.getByText(c, { exact: true })).toBeVisible();
  await expect(h.getByText('Standard von Aregoland.')).toBeVisible();
  await expect(h.getByRole('button', { name: 'Zurücksetzen' })).toHaveCount(0);

  await h.getByLabel('Neue Kategorie').fill('Training');
  await h.getByRole('button', { name: 'Hinzufügen' }).click();
  await expect(h.getByText('Training', { exact: true })).toBeVisible();
  await h.getByLabel('Neue Kategorie').fill('idee');
  await expect(h.getByRole('button', { name: 'Hinzufügen' })).toBeDisabled();
  await h.getByRole('button', { name: 'Kategorie Fehler entfernen' }).click();
  await expect(h.getByText('Fehler', { exact: true })).toHaveCount(0);

  const insult = h.getByLabel('Punkte für Beleidigung');
  await insult.fill('3');
  expect((await rules(page)).insultPoints).toBe(2);
  await insult.blur();
  await expect.poll(async () => (await rules(page)).insultPoints).toBe(3);

  await h.getByRole('button', { name: 'Stufe', exact: true }).click();
  await expect.poll(async () => (await rules(page)).ladder.length).toBe(4);
  const r = await rules(page);
  expect(r.ladder[3].from).toBeGreaterThan(r.ladder[2].from);
  expect(r.ladder[3].days).toBeGreaterThanOrEqual(r.ladder[2].days);

  await expect(h.getByText('Weicht vom Standard von Aregoland ab.')).toBeVisible();
  await h.getByRole('button', { name: 'Zurücksetzen' }).click();
  await expect(h.getByText('Standard von Aregoland.')).toBeVisible();
  const back = await rules(page);
  expect(back.categories).toEqual(['Allgemein', 'Idee', 'Fehler', 'Sonstiges']);
  expect(back.insultPoints).toBe(2);
  expect(back.ladder.length).toBe(3);
});
