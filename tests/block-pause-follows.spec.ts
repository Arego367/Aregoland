import { test, expect, type Page } from '@playwright/test';

/**
 * A time-block pause follows the appointment it was made for (3485, 5.10.2).
 *
 * „Ja, pausieren" in the new-appointment form pauses the block for the day.
 * Deleting that appointment brings the block back — before 3485 the pause
 * stayed and went only by hand. Another appointment in the block that day
 * keeps the pause; a pause laid by hand is never touched; moving the
 * appointment out of the block's window ends the pause too; cancelling the
 * form makes none. The pause names its day in „Erster Tag" / „Letzter Tag".
 *
 * Measured mutant (shipped: tests/mutants/tests/block-pause-follows.spec.ts.patch):
 * `reconcileEventPauses` out of `commitEvents` → the delete, move and heir
 * cases go red; cancel, hand-pause and the date fields stay green.
 *
 * Runs against the dev server of THIS work folder (playwright.config.ts).
 */

const MOUNT = '/tests/block-pause-follows.mount.ts';
type Exc = { id: string; startDate: string; endDate: string; eventId?: string };

async function call<T = unknown>(page: Page, name: string, ...args: unknown[]): Promise<T> {
  return page.evaluate(async ({ path, name, args }) => {
    let m: Record<string, (...a: unknown[]) => unknown>;
    try {
      m = (await import(path)) as unknown as Record<string, (...a: unknown[]) => unknown>;
    } catch (e) {
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    return await m[name](...args);
  }, { path: MOUNT, name, args }) as Promise<T>;
}

async function pauses(page: Page): Promise<Exc[]> {
  const blocks = await call<{ exceptions?: Exc[] }[]>(page, 'storedBlocks');
  return blocks[0]?.exceptions ?? [];
}

async function eventIds(page: Page): Promise<Record<string, string>> {
  const evs = await call<{ id: string; title: string }[]>(page, 'storedEvents');
  return Object.fromEntries(evs.map((e) => [e.title, e.id]));
}

/** New appointment at the form's 09:00, inside „Arbeit"; `pause` taps „Ja, pausieren". */
async function create(page: Page, title: string, pause: boolean, startTime?: string): Promise<void> {
  await page.getByRole('button', { name: 'Neuer Termin' }).first().click();
  await page.getByLabel('Titel', { exact: true }).first().fill(title);
  if (startTime) {
    const time = page.getByRole('textbox', { name: /Uhrzeit|Beginn|Start/ }).first();
    await time.fill(startTime);
  }
  if (pause) await page.getByRole('button', { name: 'Ja, pausieren' }).click();
  else await expect(page.getByRole('button', { name: 'Ja, pausieren' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Termin erstellen' }).click();
  await expect(page.getByRole('button', { name: 'Termin erstellen' })).toHaveCount(0);
}

async function remove(page: Page, title: string): Promise<void> {
  await page.locator('#block-pause-host').getByText(title).first().click();
  // 5812 (0.1.124): the appointment is a page, its delete asks in the bar.
  await page.locator('[data-event-page] [data-page-bar]').getByRole('button', { name: 'Löschen', exact: true }).click();
  const ask = page.locator('[data-page-delete-stage]');
  await ask.getByRole('button', { name: 'Löschen', exact: true }).click();
  await ask.getByRole('button', { name: 'Ja, löschen', exact: true }).click();
  await expect(page.locator('[data-event-page]')).toHaveCount(0);
}

async function mount(page: Page, handPause = false): Promise<string> {
  await page.goto('/');
  await call(page, 'mountCalendar', handPause);
  return call<string>(page, 'today');
}

test('Deleting the appointment that paused the block brings the block back', async ({ page }) => {
  const day = await mount(page);
  await create(page, 'Prüf-Paket', true);
  const ids = await eventIds(page);
  expect(await pauses(page)).toEqual([expect.objectContaining({ startDate: day, endDate: day, eventId: ids['Prüf-Paket'] })]);
  await remove(page, 'Prüf-Paket');
  await expect.poll(() => pauses(page)).toEqual([]);
});

test('The pause names its day in the block editor', async ({ page }) => {
  const day = await mount(page);
  await create(page, 'Prüf-Paket', true);
  await call(page, 'mountEditor');
  await page.getByText(/^Arbeit/).first().click();
  const [y, m, d] = day.split('-');
  await expect(page.getByRole('textbox', { name: 'Erster Tag' })).toHaveValue(`${d}.${m}.${y}`);
  await expect(page.getByRole('textbox', { name: 'Letzter Tag' })).toHaveValue(`${d}.${m}.${y}`);
});

test('Another appointment in the block that day keeps the pause', async ({ page }) => {
  const day = await mount(page);
  await create(page, 'Prüf-Eins', true);
  // The block is paused already — the second form asks nothing.
  await create(page, 'Prüf-Zwei', false);
  await remove(page, 'Prüf-Eins');
  const ids = await eventIds(page);
  await expect.poll(() => pauses(page)).toEqual([expect.objectContaining({ startDate: day, eventId: ids['Prüf-Zwei'] })]);
  await remove(page, 'Prüf-Zwei');
  await expect.poll(() => pauses(page)).toEqual([]);
});

test('Moving the appointment out of the block window ends the pause', async ({ page }) => {
  await mount(page);
  await create(page, 'Prüf-Paket', true);
  await page.locator('#block-pause-host').getByText('Prüf-Paket').first().click();
  await page.getByRole('button', { name: 'Bearbeiten' }).click();
  await page.getByRole('textbox', { name: /Uhrzeit|Beginn|Start/ }).first().fill('18:00');
  await page.getByRole('button', { name: /^Speichern$/ }).click();
  await expect.poll(() => pauses(page)).toEqual([]);
});

test('Cancelling the form after „Ja, pausieren" makes no pause', async ({ page }) => {
  await mount(page);
  await page.getByRole('button', { name: 'Neuer Termin' }).first().click();
  await page.getByRole('button', { name: 'Ja, pausieren' }).click();
  // The form is a page since 3693 (0.1.113): its header's back closes it.
  // 4873 (0.1.120): on a wide window it stands as a column beside the day
  // view — its back is the rightmost one.
  await page.getByRole('button', { name: 'Zurück', exact: true }).last().click();
  await expect(page.getByRole('button', { name: 'Termin erstellen' })).toHaveCount(0);
  expect(await pauses(page)).toEqual([]);
});

test('A pause laid by hand stays when an appointment that day goes', async ({ page }) => {
  await mount(page, true);
  // Paused by hand already — no notice, the appointment ties nothing.
  await create(page, 'Prüf-Paket', false);
  await remove(page, 'Prüf-Paket');
  expect(await pauses(page)).toEqual([expect.objectContaining({ id: 'exc-hand-3485' })]);
  expect((await pauses(page))[0].eventId).toBeUndefined();
});
