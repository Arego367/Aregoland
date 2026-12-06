import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

/**
 * 4873 (card 0.1.120): the column frame, measured on the real Einstellungen.
 * Two columns from 800 px, the opened row marked, the profile picture only in
 * the right head, „Spalte ausblenden" only in the left one, the grip keeps both
 * at 400 px or more and remembers, a hidden column is a 44 px strip, and below
 * 800 px one page as on the phone. Plus the page width rule (0.1.50): on a
 * wide window the 512 px content frame falls away.
 */

const HOST = '#column-frame-host';
const LIST_NEW = JSON.parse(readFileSync(new URL('../src/i18n/locales/de.json', import.meta.url), 'utf8')).day.listNew as string;
const COOK = JSON.parse(readFileSync(new URL('../src/i18n/locales/de.json', import.meta.url), 'utf8')).cooking as { add: { self: string }; formNewTitle: string };
const CREATE = JSON.parse(readFileSync(new URL('../src/i18n/locales/de.json', import.meta.url), 'utf8')).day.taskCreate as string;

/** The Jonas demo at `width`, on the tile `tile` (its frame `module`). */
async function openDemoTile(page: Page, tile: string, module: string, width = 1300) {
  await page.setViewportSize({ width, height: 800 });
  await page.goto('/?demo=jonas');
  await page.evaluate(() => localStorage.removeItem('aregoland_column_frame'));
  await page.getByRole('button', { name: /^Menü/ }).first().waitFor({ timeout: 40_000 });
  const frame = page.locator(`[data-column-frame="${module}"]`);
  // The demo's start may still put the start page back once; tap until the tile stands.
  await expect(async () => {
    const button = page.getByRole('button', { name: tile, exact: true });
    if (await button.isVisible()) await button.click();
    await expect(frame).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 40_000 });
  return frame;
}


async function mount(page: Page, clearMemory: boolean): Promise<void> {
  if (page.url() === 'about:blank') await page.goto('/');
  await page.evaluate(async (c) => {
    const m = await import('/tests/column-frame.mount.ts');
    await m.mountColumnFrame({ clearMemory: c });
  }, clearMemory);
  await page.waitForSelector(`${HOST} [data-column-frame="settings"]`);
}

const columns = (page: Page) => page.locator(`${HOST} [data-column-frame="settings"] > [data-column]`);
const widthOf = (page: Page, id: string) =>
  page.locator(`${HOST} [data-column="${id}"]`).evaluate((el) => el.getBoundingClientRect().width);

test('two columns on a wide window, drag, hide, remember', async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 800 });
  await mount(page, true);
  await expect(columns(page)).toHaveCount(1);
  // One column alone fills the window: the list's 512 px frame is gone.
  const listWidth = await page.locator(`${HOST} .space-y-4.mx-auto`).first().evaluate((el) => el.getBoundingClientRect().width);
  expect(listWidth).toBeGreaterThan(1200);

  await page.getByRole('button', { name: 'Erscheinungsbild' }).click();
  await expect(columns(page)).toHaveCount(2);
  await expect(page.locator(`${HOST} [aria-current="true"]`)).toHaveText(/Erscheinungsbild/);
  // 5303h (P147): shaded while the pointer still rests on it — not the card's own colour.
  const shade = async (sel: string) => page.locator(`${HOST} ${sel}`).first().evaluate((el) => {
    let node: Element | null = el.parentElement;
    let under = 'rgba(0, 0, 0, 0)';
    while (node && under === 'rgba(0, 0, 0, 0)') { under = getComputedStyle(node).backgroundColor; node = node.parentElement; }
    return { own: getComputedStyle(el).backgroundColor, under };
  });
  await page.locator(`${HOST} [aria-current="true"]`).hover();
  for (const dark of [false, true]) {
    await page.evaluate((d) => document.documentElement.classList.toggle('dark', d), dark);
    await page.waitForTimeout(400); // transition-colors
    const open = await shade('[aria-current="true"]');
    if (process.env.SHADE_LOG) console.log('shade', dark, JSON.stringify(open));
    expect(open.own).not.toBe('rgba(0, 0, 0, 0)');
    expect(open.own).not.toBe(open.under);
  }
  await expect(page.locator(`${HOST} [data-app-menu="header"]`)).toHaveCount(1);
  await expect(page.locator(`${HOST} [data-column="page"] [data-app-menu="header"]`)).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Spalte ausblenden' })).toHaveCount(1);
  await expect(page.locator(`${HOST} [data-column="list"] [data-column-hide]`)).toHaveCount(1);
  expect(Math.abs((await widthOf(page, 'list')) - (await widthOf(page, 'page')))).toBeLessThan(2);
  if (process.env.COLUMN_SHOT) await page.screenshot({ path: process.env.COLUMN_SHOT });

  const grip = page.getByRole('separator', { name: 'Spaltenbreite' });
  await grip.focus();
  for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowRight');
  expect(await widthOf(page, 'page')).toBeGreaterThanOrEqual(399.5);
  expect(await widthOf(page, 'list')).toBeGreaterThan(850);
  // P147: the line between the columns takes no width — 400 px are 400 px of content.
  expect(await page.locator(`${HOST} [data-column="page"]`).evaluate((el) => (el as HTMLElement).clientWidth)).toBeGreaterThanOrEqual(400);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_column_frame') ?? '{}'));
  expect(stored.settings.fr.list).toBeGreaterThan(stored.settings.fr.page);

  // Remembered: a fresh mount stands the same.
  await mount(page, false);
  await page.getByRole('button', { name: 'Erscheinungsbild' }).click();
  expect(await widthOf(page, 'list')).toBeGreaterThan(850);
  await page.getByRole('separator', { name: 'Spaltenbreite' }).press('Enter');
  expect(Math.abs((await widthOf(page, 'list')) - (await widthOf(page, 'page')))).toBeLessThan(2);

  await page.getByRole('button', { name: 'Spalte ausblenden' }).click();
  const strip = page.getByRole('button', { name: 'Spalte einblenden' });
  await expect(strip).toHaveText('Einstellungen');
  expect(await widthOf(page, 'list')).toBeLessThan(45);
  await expect(page.getByRole('separator')).toHaveCount(0);
  await mount(page, false);
  await page.getByRole('button', { name: 'Erscheinungsbild' }).click();
  await expect(page.getByRole('button', { name: 'Spalte einblenden' })).toBeVisible();
  await page.getByRole('button', { name: 'Spalte einblenden' }).click();
  await expect(page.getByRole('button', { name: 'Spalte ausblenden' })).toHaveCount(1);

  // Below 800 px: one page, as on the phone; no frame controls at all.
  await page.setViewportSize({ width: 700, height: 800 });
  await expect(columns(page)).toHaveCount(1);
  await expect(page.locator(`${HOST} [data-column="page"]`)).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Spalte ausblenden' })).toHaveCount(0);
  await expect(page.locator(`${HOST} [data-app-menu="header"]`)).toHaveCount(1);
  await page.getByRole('button', { name: 'Zurück', exact: true }).click();
  await expect(page.locator(`${HOST} [data-column="list"]`)).toHaveCount(1);
});

test('Kreis: list, group and area page side by side (4873k)', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1300, height: 800 });
  await page.goto('/?demo=jonas');
  await page.evaluate(() => localStorage.removeItem('aregoland_column_frame'));
  await page.getByRole('button', { name: /^Menü/ }).first().waitFor({ timeout: 40_000 });
  const frame = page.locator('[data-column-frame="kreis"]');
  // The demo's start may still put the start page back once; tap until Kreis stands.
  await expect(async () => {
    const tile = page.getByRole('button', { name: 'Kreis', exact: true });
    if (await tile.isVisible()) await tile.click();
    await expect(frame).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 40_000 });
  await expect(frame).toHaveAttribute('data-columns', '1');
  await page.getByRole('button', { name: /Familie Brandt/ }).first().click();
  await expect(frame).toHaveAttribute('data-columns', '2');
  const row = frame.locator('[data-column="list"] [aria-current="true"]');
  await expect(row).toContainText('Familie Brandt');
  await expect(row).toHaveClass(/border-accent/);
  await expect(frame.locator('[data-app-menu="header"]')).toHaveCount(1);
  await expect(frame.locator('[data-column="group"] [data-app-menu="header"]')).toHaveCount(1);
  if (process.env.COLUMN_SHOT) await page.screenshot({ path: process.env.COLUMN_SHOT.replace('.png', '-kreis.png') });
  // Level 3: an area card's gear opens its page as the third column.
  await frame.locator('[data-column="group"] button[aria-label*="Gruppen-Aufgaben"]').first().click();
  await expect(frame).toHaveAttribute('data-columns', '3');
  await expect(frame.locator('[data-column="area"]')).toContainText('Gruppen-Aufgaben');
  await expect(frame.locator('[data-app-menu="header"]')).toHaveCount(1);
  await expect(frame.locator('[data-column="area"] [data-app-menu="header"]')).toHaveCount(1);
  // „Zurück" in the group column closes it and all to its right; the list stays.
  await frame.locator('[data-column="group"] [data-device-back]').click();
  await expect(frame).toHaveAttribute('data-columns', '1');
  await expect(frame.locator('[data-column="list"]')).toHaveCount(1);
  // Phone width: the group replaces the list, as before.
  await page.setViewportSize({ width: 400, height: 800 });
  await page.getByRole('button', { name: /Familie Brandt/ }).first().click();
  await expect(frame).toHaveAttribute('data-columns', '1');
  await expect(frame.locator('[data-column="group"]')).toHaveCount(1);
});

test('Welt: filter, its broadcasts and „Filter bearbeiten" as a column (4873l)', async ({ page }) => {
  test.setTimeout(90_000);
  const frame = await openDemoTile(page, 'Welt', 'world');
  await expect(frame).toHaveAttribute('data-columns', '1');
  const open = frame.getByRole('button', { name: /^Filter .* öffnen$/ }).first();
  const name = ((await open.getAttribute('aria-label')) ?? '').replace(/^Filter (.*) öffnen$/, '$1');
  await open.click();
  await expect(frame).toHaveAttribute('data-columns', '2');
  const row = frame.locator('[data-column="overview"] [aria-current="true"]');
  await expect(row).toHaveAttribute('aria-label', `Filter ${name} öffnen`);
  await expect(frame.locator('[data-column="overview"] .border-accent')).toHaveCount(1);
  // The pencil opens the editor as the third column: no dimming, no dialog.
  await frame.getByRole('button', { name: `Filter ${name} bearbeiten` }).click();
  await expect(frame).toHaveAttribute('data-columns', '3');
  const edit = frame.locator('[data-column="edit"] [data-column-window]');
  await expect(edit).toContainText('Filter bearbeiten');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(frame.locator('[data-column="edit"] [data-app-menu="header"]')).toHaveCount(0);
  await expect(frame.locator('[data-column="content"] [data-app-menu="header"]')).toHaveCount(1);
  if (process.env.COLUMN_SHOT) await page.screenshot({ path: process.env.COLUMN_SHOT.replace('.png', '-welt.png') });
  // „Abbrechen" closes the level.
  await edit.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(frame).toHaveAttribute('data-columns', '2');
  // One column: the editor is today's dialog over the page.
  await page.setViewportSize({ width: 700, height: 800 });
  await expect(frame).toHaveAttribute('data-columns', '1');
  await frame.locator('[data-column="content"] [data-app-menu="header"]').click();
  await page.getByRole('menuitem', { name: /bearbeiten/i }).first().click();
  await expect(page.getByRole('dialog')).toContainText('Filter bearbeiten');
  await expect(frame).toHaveAttribute('data-columns', '1');
  await expect(frame.locator('[data-column="content"]')).toHaveCount(1);
});

test('Welt: an unsaved edit survives the switch between column and window (4873ab)', async ({ page }) => {
  test.setTimeout(90_000);
  const frame = await openDemoTile(page, 'Welt', 'world');
  const open = frame.getByRole('button', { name: /^Filter .* öffnen$/ }).first();
  const name = ((await open.getAttribute('aria-label')) ?? '').replace(/^Filter (.*) öffnen$/, '$1');
  await open.click();
  await frame.getByRole('button', { name: `Filter ${name} bearbeiten` }).click();
  const field = frame.locator('[data-column-window] input').first();
  await field.fill('Ungespeichert 4873');
  // Narrow: the column becomes the window — the typed name is still there.
  await page.setViewportSize({ width: 700, height: 800 });
  await expect(page.getByRole('dialog').locator('input').first()).toHaveValue('Ungespeichert 4873');
  // Wide again: the window becomes the column — still there.
  await page.setViewportSize({ width: 1300, height: 800 });
  await expect(frame.locator('[data-column-window] input').first()).toHaveValue('Ungespeichert 4873');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('Alltag: the task page stands beside the day view (4873n)', async ({ page }) => {
  test.setTimeout(90_000);
  const frame = await openDemoTile(page, 'Alltag', 'alltag');
  await expect(frame).toHaveAttribute('data-columns', '1');
  // A new task: its page opens as the second column, the day view stays usable.
  await frame.getByRole('button', { name: 'Neue Aufgabe', exact: true }).click();
  await expect(frame).toHaveAttribute('data-columns', '2');
  const taskPage = frame.locator('[data-column="task"] [data-task-page]');
  await expect(taskPage).toBeVisible();
  await expect(frame.locator('[data-column="day"] [inert]')).toHaveCount(0);
  await expect(frame.locator('[data-app-menu="header"]')).toHaveCount(1);
  await expect(taskPage.locator('[data-app-menu="header"]')).toHaveCount(1);
  await taskPage.locator('[data-device-back]').click();
  await expect(frame).toHaveAttribute('data-columns', '1');
  // An existing task: its row is marked while its page stands beside it.
  await frame.getByRole('button', { name: 'Neue Aufgabe', exact: true }).click();
  await frame.locator('[data-column="task"] [data-task-page] input').first().fill('Spalten-Probe 4873');
  await frame.locator('[data-column="task"] [data-task-page]').getByRole('button', { name: CREATE }).click();
  await expect(frame).toHaveAttribute('data-columns', '1');
  await frame.getByRole('button', { name: /^(Aufgabe öffnen|„Spalten-Probe 4873“ öffnen)$/ }).last().click();
  await expect(frame).toHaveAttribute('data-columns', '2');
  await expect(frame.locator('[data-column="task"] [data-task-page]')).toContainText('Aufgabe bearbeiten');
  await expect(frame.locator('[data-column="day"] [aria-current="true"]')).toHaveCount(1);
  if (process.env.COLUMN_SHOT) await page.screenshot({ path: process.env.COLUMN_SHOT.replace('.png', '-alltag.png') });
  // 4873ag — what the task page opens is level 3: „Neue Liste" stands as the third column.
  await frame.locator('[data-column="task"] [data-task-page]').getByRole('button', { name: /^Weitere Angaben/ }).click();
  // 5267: „Neue Liste" stands under the switch „Gehört in eine Liste".
  await frame.locator('[data-column="task"] [data-task-page]').getByRole('switch', { name: 'Gehört in eine Liste' }).click();
  await frame.locator('[data-column="task"] [data-task-page]').getByRole('button', { name: LIST_NEW }).click();
  await expect(frame).toHaveAttribute('data-columns', '3');
  await expect(frame.locator('[data-column="list"] [data-list-page]')).toBeVisible();
  await expect(frame.locator('[data-column="task"] [inert]')).toHaveCount(0);
  await expect(frame.locator('[data-app-menu="header"]')).toHaveCount(1);
  await expect(frame.locator('[data-column="list"] [data-app-menu="header"]')).toHaveCount(1);
  await frame.locator('[data-column="list"] [data-device-back]').click();
  await expect(frame).toHaveAttribute('data-columns', '2');
  // 4873ag — „Neuer Termin" from the day view replaces the task page as level 2.
  await frame.getByRole('button', { name: 'Neuer Termin', exact: true }).click();
  await expect(frame).toHaveAttribute('data-columns', '2');
  await expect(frame.locator('[data-column="task"]')).toHaveCount(0);
  const form = frame.locator('[data-column="eventform"] [data-event-form-page]');
  await form.locator('input').first().fill('Spalten-Termin 4873');
  await form.getByRole('button', { name: 'Termin erstellen' }).click();
  await expect(frame).toHaveAttribute('data-columns', '1');
  // Opening the appointment: its detail stands as level 2, its row marked, no dimming.
  await frame.getByRole('button', { name: /^Spalten-Termin 4873/ }).first().click();
  await expect(frame).toHaveAttribute('data-columns', '2');
  await expect(frame.locator('[data-column="event"] [data-event-page]')).toContainText('Spalten-Termin 4873');
  await expect(frame.locator('[data-column="day"] [aria-current="true"]')).toContainText('Spalten-Termin 4873');
  await expect(page.locator('.inset-visible[data-device-back]')).toHaveCount(0);
  // 5812 (0.1.124): the appointment is a page — its back arrow closes it.
  await frame.locator('[data-column="event"]').getByRole('button', { name: 'Zurück', exact: true }).click();
  await expect(frame).toHaveAttribute('data-columns', '1');
  // A list's pencil opens the list page as level 2.
  await frame.getByRole('button', { name: /^Listen/ }).click();
  await frame.getByRole('button', { name: 'Bearbeiten', exact: true }).first().click();
  await expect(frame).toHaveAttribute('data-columns', '2');
  await expect(frame.locator('[data-column="list"] [data-list-page]')).toBeVisible();
  await frame.locator('[data-column="list"] [data-device-back]').click();
  await expect(frame).toHaveAttribute('data-columns', '1');
  // Phone width: the task page covers the screen as before.
  await page.setViewportSize({ width: 400, height: 800 });
  await frame.getByRole('button', { name: 'Neue Aufgabe', exact: true }).click();
  await expect(page.locator('[data-task-page].inset-visible')).toHaveCount(1);
  await expect(frame).toHaveAttribute('data-columns', '1');
});

test('Asks before replacing a column with unsaved input (4873aj)', async ({ page }) => {
  test.setTimeout(120_000);
  // Welt: an edited filter editor, then another filter is opened.
  const welt = await openDemoTile(page, 'Welt', 'world');
  const rows = welt.getByRole('button', { name: /^Filter .* öffnen$/ });
  const nameOf = async (i: number) => ((await rows.nth(i).getAttribute('aria-label')) ?? '').replace(/^Filter (.*) öffnen$/, '$1');
  const a = await nameOf(0);
  const b = await nameOf(1);
  await rows.nth(0).click();
  await welt.getByRole('button', { name: `Filter ${a} bearbeiten` }).click();
  const field = welt.locator('[data-column-window] input').first();
  await field.fill('Ungespeichert 4873aj');
  await welt.getByRole('button', { name: `Filter ${b} öffnen` }).click();
  const ask = page.getByRole('alertdialog');
  await expect(ask).toContainText('Ungespeichertes verwerfen?');
  await ask.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(ask).toHaveCount(0);
  await expect(welt.locator('[data-column-window] input').first()).toHaveValue('Ungespeichert 4873aj');
  await welt.getByRole('button', { name: `Filter ${b} öffnen` }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Verwerfen und öffnen' }).click();
  await expect(welt.locator('[data-column="edit"]')).toHaveCount(0);
  await expect(welt.locator('[data-column="overview"] [aria-current="true"]')).toHaveAttribute('aria-label', `Filter ${b} öffnen`);
  // Untouched: the editor is replaced without a question.
  await welt.getByRole('button', { name: `Filter ${b} bearbeiten` }).click();
  await welt.getByRole('button', { name: `Filter ${a} öffnen` }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(welt.locator('[data-column="edit"]')).toHaveCount(0);

  // Alltag: a new task with a typed title, then „Neuer Termin".
  const alltag = await openDemoTile(page, 'Alltag', 'alltag');
  await alltag.getByRole('button', { name: 'Neue Aufgabe', exact: true }).click();
  await alltag.locator('[data-column="task"] [data-task-page] input').first().fill('Halb fertig 4873aj');
  await alltag.getByRole('button', { name: 'Neuer Termin', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toContainText('Ungespeichertes verwerfen?');
  // Meanwhile the new page stands nowhere — no window over the screen.
  await expect(page.locator('[data-event-form-page].inset-visible')).toHaveCount(0);
  await page.getByRole('alertdialog').getByRole('button', { name: 'Abbrechen' }).click();
  await expect(alltag.locator('[data-column="task"] [data-task-page] input').first()).toHaveValue('Halb fertig 4873aj');
  await expect(alltag.locator('[data-column="eventform"]')).toHaveCount(0);
  await expect(page.locator('[data-event-form-page]')).toHaveCount(0);
  await alltag.getByRole('button', { name: 'Neuer Termin', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Verwerfen und öffnen' }).click();
  await expect(alltag.locator('[data-column="eventform"] [data-event-form-page]')).toBeVisible();
  await expect(alltag.locator('[data-column="task"]')).toHaveCount(0);
});

test('Kochen, Haus, Wolke: what is opened stands beside its list (4873o)', async ({ page }) => {
  test.setTimeout(150_000);
  // Kochen: „+ Rezept" → typing it in: the form stands as a column beside the recipes.
  const kochen = await openDemoTile(page, 'Kochen', 'cooking');
  await kochen.getByRole('button', { name: 'Rezept', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: new RegExp(COOK.add.self) }).click();
  await expect(kochen).toHaveAttribute('data-columns', '2');
  await expect(kochen.locator('[data-column="edit"] [data-column-window]')).toContainText(COOK.formNewTitle);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Haus: „Neues Haus" (from the menu) stands beside the list of houses.
  const haus = await openDemoTile(page, 'Haus', 'spaces');
  await haus.locator('[data-app-menu="header"]').click();
  await page.getByRole('menuitem', { name: 'Neues Haus' }).click();
  await expect(haus).toHaveAttribute('data-columns', '2');
  await expect(haus.locator('[data-column="list"]')).toHaveCount(1);
  await expect(haus.locator('[data-app-menu="header"]')).toHaveCount(1);
  await expect(haus.locator('[data-column="newMenu"] [data-app-menu="header"]')).toHaveCount(1);
  if (process.env.COLUMN_SHOT) await page.screenshot({ path: process.env.COLUMN_SHOT.replace('.png', '-haus.png') });

  // Wolke: the devices page beside the folders, its row marked.
  const wolke = await openDemoTile(page, 'Wolke', 'cloud');
  await wolke.getByRole('button', { name: 'Geräte öffnen' }).first().click();
  await expect(wolke).toHaveAttribute('data-columns', '2');
  await expect(wolke.locator('[data-column="folders"] [aria-current="true"]')).toHaveCount(1);
  await expect(wolke.locator('[data-column="devices"] [data-app-menu="header"]')).toHaveCount(1);

  // Phone width: one page as before.
  await page.setViewportSize({ width: 400, height: 800 });
  await expect(wolke).toHaveAttribute('data-columns', '1');
  await expect(wolke.locator('[data-column="devices"]')).toHaveCount(1);

  // Tresor: „Neu" → „Neues Passwort": the entry form stands as a column beside the list.
  const tresor = await openDemoTile(page, 'Tresor', 'passwords');
  await tresor.getByRole('button', { name: 'Neu', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Neues Passwort/ }).click();
  await expect(tresor).toHaveAttribute('data-columns', '2');
  await expect(tresor.locator('[data-column="item"] [data-column-window]')).toContainText('Neuer Eintrag');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('Menschen: list, chat and contact details side by side (4873m)', async ({ page }) => {
  test.setTimeout(120_000);
  const frame = await openDemoTile(page, 'Menschen', 'menschen');
  await expect(frame).toHaveAttribute('data-columns', '1');
  // A chat opened from the list stands beside it; the person's row is marked.
  await frame.getByRole('button', { name: /^Chat mit .* öffnen$/ }).first().click();
  await expect(frame).toHaveAttribute('data-columns', '2');
  await expect(frame.locator('[data-column="list"] [aria-current="true"]')).toHaveCount(1);
  await expect(frame.locator('[data-app-menu="header"]')).toHaveCount(1);
  await expect(frame.locator('[data-column="chat"] [data-app-menu="header"]')).toHaveCount(1);
  if (process.env.COLUMN_SHOT) await page.screenshot({ path: process.env.COLUMN_SHOT.replace('.png', '-menschen.png') });
  // A person's picture opens their details as the third column, no darkened screen.
  await frame.locator('[data-column="list"]').getByRole('button', { name: /^Profil von .* öffnen$|öffnen$/ }).first().click();
  await expect(frame).toHaveAttribute('data-columns', '3');
  await expect(frame.locator('[data-column="contact"] [data-column-window]')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // „Zurück" in the chat closes the chat and the details to its right; the list stands again.
  await frame.locator('[data-column="chat"] [data-device-back]').first().click();
  await expect(frame.locator('[data-column="chat"]')).toHaveCount(0);
  await expect(frame.locator('[data-column="contact"]')).toHaveCount(0);
  await expect(frame).toHaveAttribute('data-columns', '1');
  // Phone width: the chat replaces the list as before.
  await page.setViewportSize({ width: 400, height: 800 });
  await frame.getByRole('button', { name: /^Chat mit .* öffnen$/ }).first().click();
  await expect(frame).toHaveAttribute('data-columns', '1');
  await expect(frame.locator('[data-column="chat"]')).toHaveCount(1);
});

test('Haus: a channel opened in a house stands beside it (4873am)', async ({ page }) => {
  test.setTimeout(150_000);
  const haus = await openDemoTile(page, 'Haus', 'spaces');
  // The Jonas demo has no house — make one (it stays on this device).
  await haus.locator('[data-app-menu="header"]').click();
  await page.getByRole('menuitem', { name: 'Neues Haus' }).click();
  await page.getByRole('button', { name: /^Haus erstellen/ }).click();
  await haus.getByRole('button', { name: /^Leer erstellen/ }).click();
  await page.getByRole('button', { name: 'Weiter', exact: true }).click();
  await haus.locator('[data-column="create"] input').first().fill('Spalten-Haus');
  await haus.locator('[data-column="create"] button').last().click();
  await expect(haus.locator('[data-column="detail"]')).toBeVisible();
  // The house's „Chats" → its channel: the channel stands as the third column.
  await haus.locator('[data-column="detail"]').getByRole('button', { name: /^Chats \d/ }).click();
  await haus.locator('[data-column="detail"] button').filter({ hasText: /^Global/ }).first().click();
  await expect(haus).toHaveAttribute('data-columns', '3');
  await expect(haus.locator('[data-column="channel"]')).toBeVisible();
  await expect(haus.locator('[data-column="detail"] [aria-current="true"]')).toHaveCount(1);
  await expect(haus.locator('[data-app-menu="header"]')).toHaveCount(1);
  await expect(haus.locator('[data-column="channel"] [data-app-menu="header"]')).toHaveCount(1);
  if (process.env.COLUMN_SHOT) await page.screenshot({ path: process.env.COLUMN_SHOT.replace('.png', '-hauskanal.png') });
  // The channel's „Zurück" closes it; the house stands.
  await haus.locator('[data-column="channel"] [data-device-back]').first().click();
  await expect(haus.locator('[data-column="channel"]')).toHaveCount(0);
  await expect(haus.locator('[data-column="detail"]')).toBeVisible();
  // Phone width: the channel stands in place of the house, as before.
  await page.setViewportSize({ width: 400, height: 800 });
  await haus.locator('[data-column="detail"] button').filter({ hasText: /^Global/ }).first().click();
  await expect(haus).toHaveAttribute('data-columns', '1');
  await expect(haus.locator('[data-column="channel"]')).toHaveCount(0);
  await expect(haus.locator('[data-column="detail"]')).toContainText('Global');
});
