import { test, expect, type Page } from '@playwright/test';

/**
 * Calendar form fixes (3197a), on the real forms.
 *
 * - Time block „Nicht stören": folding the section open or shut no longer
 *   switches DnD on or drops its contact list; a switch of its own decides.
 * - Time block holiday range: an end before the start is said under the field
 *   and blocks saving (it matched no day — the block would not pause, silently).
 * - Birthday: a 29 February in a year without it is said under the date and
 *   nothing is stored; without a year it is a real birthday. Since 3300b/f the
 *   own birthdays are entered in Einstellungen → Alltag → Geburtstage (the
 *   calendar's own edit dialog is gone), so the case drives that form.
 * - Event form: saving an entry with an existing label in another colour does
 *   not re-colour the stored label (on every device).
 *
 * Measured mutants (CalendarScreen.tsx until 3300b; the time block form is
 * TimeBlockEditor.tsx since), each red on its own case only:
 *   DnD saved as `showDnd ? {…, enabled: true}` (pre-3197) -> both DnD cases
 *   holiday check out of the save button's `disabled`      -> holiday case
 *   `dateImpossible` out of the birthday save's `disabled`  -> birthday case
 *   an existing label re-coloured on save (pre-3197)        -> label case
 * Re-measured 3715 on the birthday case: parseBirthdayDE without its year
 * check (calendar-birthdays.ts) -> birthday case red.
 * Shipped: tests/mutants/tests/calendar-forms.spec.ts.patch (the DnD one).
 *
 * Runs against the dev server of THIS work folder (playwright.config.ts).
 */

const MOUNT = '/tests/calendar-forms.mount.ts';
type Mod = Record<string, (...a: unknown[]) => unknown>;

async function call<T = unknown>(page: Page, name: string, ...args: unknown[]): Promise<T> {
  return page.evaluate(async ({ path, name, args }) => {
    let m: Mod;
    try {
      m = (await import(path)) as unknown as Mod;
    } catch (e) {
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    if (name === 'mountBlocks') return await m.mountBlocks([(m.block as (o: unknown) => unknown)(args[0])]);
    return await m[name](...args);
  }, { path: MOUNT, name, args }) as Promise<T>;
}

const DND_LIST = { enabled: false, allowedContacts: ['AL-TEST-OMA-3197'], notificationMode: 'silent' };

/** 5812 (0.1.124): the editor is a page — its first section „Deine Zeitblöcke"
 *  holds the stored blocks; the add card under it carries the same sections. */
function list(page: Page) {
  return page.locator('[data-time-block-page] section').first();
}

async function openBlock(page: Page): Promise<void> {
  await page.getByText(/^Arbeit \|/).click();
}

async function savedDnd(page: Page) {
  const blocks = await call<{ doNotDisturb?: { enabled: boolean; allowedContacts: string[] } }[] | null>(page, 'getSavedBlocks');
  return blocks?.[0]?.doNotDisturb;
}

test('Opening the „Nicht stören" section does not switch it on, and the contact list stays', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountBlocks', { doNotDisturb: DND_LIST });
  await openBlock(page);
  await list(page).getByRole('button', { name: /^Nicht stören/ }).click();
  await expect(list(page).getByRole('switch', { name: 'Nicht stören' })).toHaveAttribute('aria-checked', 'false');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  const dnd = await savedDnd(page);
  expect(dnd?.enabled).toBe(false);
  expect(dnd?.allowedContacts).toEqual(['AL-TEST-OMA-3197']);
});

test('Switching „Nicht stören" off keeps its contact list', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountBlocks', { doNotDisturb: { ...DND_LIST, enabled: true } });
  await openBlock(page);
  await expect(list(page).getByRole('button', { name: /^Nicht stören Aktiv/ })).toBeVisible();
  const sw = list(page).getByRole('switch', { name: 'Nicht stören' });
  if (!(await sw.isVisible())) await list(page).getByRole('button', { name: /^Nicht stören/ }).click();
  await sw.click();
  await expect(list(page).getByRole('button', { name: /^Nicht stören Aus/ })).toBeVisible();
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  const dnd = await savedDnd(page);
  expect(dnd?.enabled).toBe(false);
  expect(dnd?.allowedContacts).toEqual(['AL-TEST-OMA-3197']);
});

test('A holiday that ends before it starts is said and blocks saving', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountBlocks', { exceptions: [{ id: 'ex-3197', startDate: '2026-10-20', endDate: '2026-10-10' }] });
  await openBlock(page);
  await expect(page.getByText('Der letzte Tag liegt vor dem ersten Tag.')).toBeVisible();
  const save = page.getByRole('button', { name: 'Speichern', exact: true });
  await expect(save).toBeDisabled();
  const last = page.getByRole('textbox', { name: 'Letzter Tag' });
  await last.fill('');
  await last.pressSequentially('25102026');
  await expect(page.getByText('Der letzte Tag liegt vor dem ersten Tag.')).toHaveCount(0);
  await expect(save).toBeEnabled();
});

test('A 29 February in a year without it is said and not stored', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountCalendarWithBirthday');
  // 5812: birthdays stand on the page „Monatsansicht" — the Monat view's gear opens it.
  await page.getByRole('tab', { name: 'Monat', exact: true }).click();
  await page.getByRole('button', { name: 'Monatsansicht einstellen' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Lea');
  const date = page.getByLabel('Datum', { exact: true });
  await date.fill('29.02.2023');
  const save = page.getByRole('button', { name: 'Eintragen', exact: true });
  await save.click();
  await expect(page.getByText('Dieses Datum gibt es nicht.', { exact: false })).toBeVisible();
  expect(await call<unknown[]>(page, 'storedBirthdays')).toHaveLength(0);
  // Without a year the 29 February is a real birthday.
  await date.fill('29.02.');
  await save.click();
  await expect(page.getByText('Dieses Datum gibt es nicht.', { exact: false })).toHaveCount(0);
  const stored = await call<{ date: string; year?: number }[]>(page, 'storedBirthdays');
  expect(stored).toHaveLength(1);
  expect(stored[0].date).toBe('02-29');
  expect(stored[0].year).toBeUndefined();
});

test('Saving an entry in red with the label „Sport" leaves the stored blue label blue', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountEventForm');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  const ev = await call<{ color: string; label?: string } | null>(page, 'getSavedEvent');
  expect(ev?.label).toBe('Sport');
  expect(ev?.color).toBe('red');
  const labels = await call<{ name: string; color: string }[]>(page, 'storedLabels');
  expect(labels).toEqual([expect.objectContaining({ name: 'Sport', color: 'blue' })]);
});
