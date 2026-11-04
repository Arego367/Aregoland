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
 *     „Abbrechen" in stage 2 leaves the template;
 *   - 4012bu: a house emoji's bin the same way (P38's emoji part, which the
 *     check seat cannot set up — adding needs the house storage, deleting not).
 *
 * The failed close is made by refusing `crypto.subtle.sign` once stage 2
 * stands: `signWithAccountKey` then answers null and `createSpaceDeath` has
 * no proof (`spaces.deleteSignFailed`).
 *
 * 3305: the same close from the founder's OTHER device (the Windows app beside
 * the phone). Before, the button stood there and „Ja, Haus löschen" ended
 * silently: `handleDeleteSpace` let only the founder's own device id through.
 * Now that device signs in the founder's name, and the proof it leaves checks
 * against the founder exactly as the members check it. A device whose proof
 * names another account key is refused with its own text.
 *
 * Measured mutant, red on the failed-close case only: `closeOnConfirm={false}`
 * dropped from the house question (tests/mutants/tests/house-delete-stages.spec.ts.patch).
 * 4012bu, measured by hand: `variant="delete"` dropped from the emoji question
 * (one stage only) turns both emoji cases red.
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
  await expect(d).toContainText('Aufgaben, die schon daraus angelegt sind, bleiben.');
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

// 4012bu: P38's emoji part — the check seat has no house storage on dev to add
// one, deleting one needs none. Stage 1 shows the picture and the shortcode.
async function emojiToStageTwo(page: Page): Promise<void> {
  await page.getByRole('button', { name: /Eigene Emojis/ }).first().click();
  await expect(page.getByText(':kuchen:')).toBeVisible();
  await page.getByRole('button', { name: 'Emoji löschen', exact: true }).click();
  const d = dialog(page);
  await expect(d).toContainText('Emoji wirklich löschen?');
  await expect(d).toContainText(':kuchen:');
  await d.getByRole('button', { name: 'Löschen', exact: true }).click();
  await expect(d).toContainText(':kuchen: ist danach aus diesem Haus weg, für alle.');
}
const emojisStored = (page: Page) => page.evaluate(() => localStorage.getItem('aregoland_space_custom_emojis') ?? '');

test('emoji bin asks twice, Abbrechen in stage 2 keeps the emoji', async ({ page }) => {
  await mount(page, 'emojis');
  await emojiToStageTwo(page);
  await dialog(page).getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByText(':kuchen:')).toBeVisible();
  expect(await emojisStored(page)).toContain('em-1');
});

test('emoji bin: the final yes takes the emoji', async ({ page }) => {
  await mount(page, 'emojis');
  await emojiToStageTwo(page);
  await dialog(page).getByRole('button', { name: /^Ja, / }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByText(':kuchen:')).toHaveCount(0);
  expect(await emojisStored(page)).not.toContain('em-1');
});

const closeFromHere = async (page: Page) => {
  await toStageTwo(page);
  await dialog(page).getByRole('button', { name: 'Ja, Haus löschen', exact: true }).click();
};

test('Haus löschen on the founder\'s other device: the house is closed for everyone', async ({ page }) => {
  await mount(page, 'haus-einstellungen-zweitgeraet');
  await closeFromHere(page);
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByText('Haus geschlossen')).toBeVisible();
  // The proof names the founder, not this device, and holds against the founder
  // the way every member checks it.
  const proof = await page.evaluate(async () => {
    const m = await import(/* @vite-ignore */ '/src/app/lib/space-death.ts');
    const death = m.getSpaceDeath('space-1');
    const founderId = localStorage.getItem('test_3305_founder_id') ?? '';
    return {
      founderMatches: death?.founder_id === founderId,
      holds: await m.verifySpaceDeath(death, { spaceId: 'space-1', founderId }),
    };
  });
  expect(proof).toEqual({ founderMatches: true, holds: true });
});

test('Haus löschen on the other device: a proof for another account key is refused', async ({ page }) => {
  await mount(page, 'haus-einstellungen-zweitgeraet-fremder-schluessel');
  await closeFromHere(page);
  const d = dialog(page);
  await expect(d).toContainText('Von diesem Gerät lässt sich das Haus gerade nicht schließen');
  expect(await spacesStored(page)).toContain('space-1');
  const dead = await page.evaluate(async () => {
    const m = await import(/* @vite-ignore */ '/src/app/lib/space-death.ts');
    return m.isSpaceDead('space-1');
  });
  expect(dead).toBe(false);
});
