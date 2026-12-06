import { test, expect, type Page } from '@playwright/test';

/**
 * Invitation edits (3194a).
 *
 * P7-4: edit, delete („Entfernen“) and duplicate stand only at an OWN entry. A received
 * invitation is not in `events` — delete found nothing, edit put an
 * `invite-…` copy into my calendar. Its detail shows none of the three.
 *
 * P6-7: an occurrence of a series is being edited while another device deletes
 * the series. Saving no longer drops what was typed: it becomes a single entry
 * with an id of its own (the old one carries the series' tombstone), without a
 * rule, and a notice says so.
 *
 * Runs against the dev server of THIS work folder (playwright.config.ts).
 */

const MOUNT = '/tests/invitation-edits.mount.ts';

async function call<T = unknown>(page: Page, name: string): Promise<T> {
  return page.evaluate(async ({ path, name }) => {
    let m: Record<string, () => unknown>;
    try {
      m = (await import(path)) as unknown as Record<string, () => unknown>;
    } catch (e) {
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    return await m[name]();
  }, { path: MOUNT, name }) as Promise<T>;
}

async function mount(page: Page): Promise<void> {
  await page.goto('/');
  await call(page, 'mountCalendar');
  await page.getByRole('tab', { name: 'Woche', exact: true }).click();
}


// 5812 (0.1.124): the detail is a page — its title is the header's h1, the
// actions stand in its bottom bar, and delete asks in that bar (no window).
// „Entfernen" turns into „Löschen" (5812at) — both are matched.
const DEL = /^(Entfernen|Löschen)$/;

test('A received invitation offers no edit, delete or duplicate', async ({ page }) => {
  await mount(page);
  await page.locator('#invitation-edits-host').getByText('Elternabend').first().click();
  await expect(page.getByRole('heading', { name: 'Elternabend', level: 1 })).toBeVisible();
  await expect(page.locator('[data-event-page] [data-page-bar]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Bearbeiten' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: DEL })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Duplizieren' })).toHaveCount(0);
});

test('An own entry keeps edit and delete', async ({ page }) => {
  await mount(page);
  await page.locator('#invitation-edits-host').getByText('Laufen').first().click();
  await expect(page.getByRole('heading', { name: 'Laufen', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Bearbeiten' })).toBeVisible();
  await expect(page.getByRole('button', { name: DEL })).toBeVisible();
});

test('Editing one occurrence of a series deleted meanwhile saves it as a single entry', async ({ page }) => {
  await mount(page);
  await page.locator('#invitation-edits-host').getByText('Laufen').first().click();
  await page.getByRole('button', { name: 'Bearbeiten' }).click();
  // 5812: the scope choice is a page of its own, no window.
  await expect(page.getByRole('heading', { name: 'Wiederkehrenden Termin bearbeiten', level: 1 })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: /Nur diesen Termin/ }).click();
  const title = page.locator('input[value="Laufen"]').first();
  await title.fill('Laufen im Park');

  await call(page, 'deleteSeriesElsewhere');
  await page.getByRole('button', { name: /^Speichern$/ }).click();

  await expect.poll(() => call<string[]>(page, 'shownToasts')).toContainEqual(
    expect.stringContaining('Die Serie gibt es nicht mehr'),
  );
  await expect(page.locator('#invitation-edits-host').getByText('Laufen im Park')).toHaveCount(1);
  const stored = await call<{ id: string; title: string; rrule?: string }[]>(page, 'storedEvents');
  expect(stored).toHaveLength(1);
  expect(stored[0].title).toBe('Laufen im Park');
  expect(stored[0].rrule).toBeUndefined();
  expect(stored[0].id).not.toBe('own-3194-serie');
});

test('3276/5812: deleting a series asks twice in the page bar, the scope is chosen in stage 1', async ({ page }) => {
  await mount(page);
  await page.locator('#invitation-edits-host').getByText('Laufen').first().click();
  await page.getByRole('button', { name: DEL }).click();
  const bar = page.locator('[data-page-delete-stage]');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(bar).toContainText('„Laufen“');
  await expect(bar.getByRole('radio', { name: 'Nur diesen Termin' })).toBeChecked();
  await bar.getByRole('radio', { name: 'Alle Termine der Serie' }).click();
  await bar.getByRole('button', { name: DEL }).click();
  await expect(bar).toHaveAttribute('data-page-delete-stage', '2');
  await expect(bar).toContainText('Die ganze Serie ist danach weg.');
  // Ein zweiter Tipp auf dieselbe Stelle bricht ab — nichts ist weg.
  await bar.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await expect(bar).toHaveCount(0);
  expect(await call<unknown[]>(page, 'storedEvents')).toHaveLength(1);
  await page.getByRole('button', { name: DEL }).click();
  await bar.getByRole('radio', { name: 'Alle Termine der Serie' }).click();
  await bar.getByRole('button', { name: DEL }).click();
  await bar.getByRole('button', { name: 'Ja, löschen', exact: true }).click();
  await expect.poll(() => call<unknown[]>(page, 'storedEvents')).toHaveLength(0);
});
