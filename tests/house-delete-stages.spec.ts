import { test, expect, type Page } from '@playwright/test';
import { waitForAppCss } from './stable-box';

/**
 * The delete questions of the house screens ask twice (0.1.8, 3276i; test
 * owed since round 3281 — 3283). Checked at the REAL screens:
 *   - „Haus löschen": stage 1 offers the handover, stage 2 says it is final,
 *     „Ja, Haus löschen" closes the house (its row stays, „Haus geschlossen",
 *     2096);
 *   - a failed close keeps the window open with its refusal (closeOnConfirm
 *     off) and the house open — before 3276 the refusal stood under the
 *     inline stage 3, a dialog that closed on confirm would swallow it;
 *   - „Ja, übertragen" in stage 1 closes the question and opens the handover
 *     request (1617), nothing is closed;
 *   - a template's bin opens the question, nothing goes before „Ja, löschen";
 *     „Abbrechen" in stage 2 leaves the template.
 *
 * The failed close is made by refusing `crypto.subtle.sign` once stage 2
 * stands: `signWithAccountKey` then answers null and `createSpaceDeath` has
 * no proof (`spaces.deleteSignFailed`).
 *
 * Measured mutant, red on the failed-close case only: `closeOnConfirm={false}`
 * dropped from the house question (tests/mutants/tests/house-delete-stages.spec.ts.patch).
 *
 * Cases: `house-delete-stages.mount.ts`.
 */
const MODUL = '/tests/house-delete-stages.mount.ts';

async function mount(page: Page, fall: string): Promise<void> {
  await page.goto('/');
  await page.evaluate(async ({ modul, fall }) => {
    const m = await import(/* @vite-ignore */ modul);
    await m.mountCase(fall, false);
  }, { modul: MODUL, fall });
  await waitForAppCss(page);
}

const dialog = (page: Page) => page.getByRole('alertdialog');
const spacesStored = (page: Page) =>
  page.evaluate(() => (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as { id: string }[]).map((s) => s.id));

async function toStageTwo(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Haus löschen', exact: true }).click();
  const d = dialog(page);
  await expect(d).toContainText('Möchtest du dieses Haus wirklich löschen?');
  await expect(d.getByRole('button', { name: 'Ja, übertragen', exact: true })).toBeVisible();
  await d.getByRole('button', { name: 'Haus löschen', exact: true }).click();
  await expect(d).toContainText('Das Haus ist danach für alle geschlossen');
  await expect(d.getByRole('button', { name: 'Ja, übertragen', exact: true })).toHaveCount(0);
}

test('Haus löschen: two stages, then the house is closed', async ({ page }) => {
  await mount(page, 'haus-einstellungen');
  await expect(page.getByText('Haus geschlossen')).toHaveCount(0);
  await toStageTwo(page);
  await dialog(page).getByRole('button', { name: 'Ja, Haus löschen', exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByText('Haus geschlossen')).toBeVisible();
});

test('Haus löschen: a failed close keeps the window and its refusal', async ({ page }) => {
  await mount(page, 'haus-einstellungen');
  await toStageTwo(page);
  await page.evaluate(() => {
    crypto.subtle.sign = () => Promise.reject(new Error('test: sign refused'));
  });
  const d = dialog(page);
  await d.getByRole('button', { name: 'Ja, Haus löschen', exact: true }).click();
  await expect(d).toContainText('Das Haus konnte nicht geschlossen werden – bitte noch einmal bestätigen.');
  // A dialog that closed on confirm still shows the refusal for its ~300 ms
  // exit animation (measured with closeOnConfirm dropped) — so the window is
  // checked after that, by its own open state.
  await page.waitForTimeout(800);
  await expect(d).toHaveAttribute('data-state', 'open');
  await expect(d.getByRole('button', { name: 'Ja, Haus löschen', exact: true })).toBeVisible();
  expect(await spacesStored(page)).toContain('space-1');
});

test('Haus löschen: „Ja, übertragen" leads to the handover request, nothing is closed', async ({ page }) => {
  await mount(page, 'haus-einstellungen');
  const handover = page.getByRole('button', { name: /Gründer-Übertragung beantragen/ });
  await expect(handover).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('button', { name: 'Haus löschen', exact: true }).click();
  await dialog(page).getByRole('button', { name: 'Ja, übertragen', exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(handover).toHaveAttribute('aria-expanded', 'true');
  expect(await spacesStored(page)).toContain('space-1');
});

test('template bin asks twice, Abbrechen in stage 2 keeps the template', async ({ page }) => {
  await mount(page, 'vorlagen');
  await page.getByRole('button', { name: /Vorlagen/ }).first().click();
  await expect(page.getByText('Wochen-Putzplan')).toBeVisible();
  await page.getByRole('button', { name: 'Löschen', exact: true }).click();
  const d = dialog(page);
  await expect(d).toContainText('Vorlage „Wochen-Putzplan“ löschen?');
  await d.getByRole('button', { name: 'Löschen', exact: true }).click();
  await expect(d).toContainText('Die Vorlage „Wochen-Putzplan“ ist danach weg.');
  await d.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await expect(d).toHaveCount(0);
  await expect(page.getByText('Wochen-Putzplan')).toBeVisible();
  const kept = await page.evaluate(() => localStorage.getItem('aregoland_room_task_templates_space-1') ?? '');
  expect(kept).toContain('tpl-1');
});

test('template bin: „Ja, löschen" takes the template', async ({ page }) => {
  await mount(page, 'vorlagen');
  await page.getByRole('button', { name: /Vorlagen/ }).first().click();
  await page.getByRole('button', { name: 'Löschen', exact: true }).click();
  await dialog(page).getByRole('button', { name: 'Löschen', exact: true }).click();
  await dialog(page).getByRole('button', { name: 'Ja, löschen', exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByText('Wochen-Putzplan')).toHaveCount(0);
});
