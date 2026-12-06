import { test, expect, type Page } from '@playwright/test';

/**
 * „Neuer Termin“, second round (4115, `0 App Module.md` 0.1.113 + 0.1.42), on
 * the real form:
 *
 * - the main action is never disabled: an empty title saves as „Termin“;
 * - repetition is a switch: „Alle 2 Wochen“ with the start date's weekday
 *   preset gives FREQ=WEEKLY;INTERVAL=2;BYDAY=MO;
 * - „Farbe wählen“: a ready colour taken is stored as its value, joins the own
 *   row once, and a ready colour already in the row is not offered again.
 *
 * Measured mutant: the title fallback removed (`title.trim()` alone) -> the
 * empty-title case red (tests/mutants/tests/event-form-4115.spec.ts.patch).
 *
 * Runs against the dev server of THIS work folder (playwright.config.ts).
 */

const MOUNT = '/tests/calendar-forms.mount.ts';
type Mod = Record<string, (...a: unknown[]) => unknown>;

async function call<T = unknown>(page: Page, name: string, ...args: unknown[]): Promise<T> {
  return page.evaluate(async ({ path, name, args }) => {
    const m = (await import(path)) as unknown as Mod;
    return await m[name](...args);
  }, { path: MOUNT, name, args }) as Promise<T>;
}

type Saved = { title: string; color: string; rrule?: string } | null;

test('An empty title saves as „Termin“ — the main action is never grey', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountNewEventForm');
  const save = page.getByRole('button', { name: 'Termin erstellen', exact: true });
  await expect(save).toBeEnabled();
  await save.click();
  const ev = await call<Saved>(page, 'getSavedEvent');
  expect(ev?.title).toBe('Termin');
  expect(ev?.rrule).toBeUndefined();
});

test('„Wiederholen“ with „Alle 2 Wochen“ keeps the start date’s weekday', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountNewEventForm');
  await page.getByRole('switch', { name: 'Wiederholen' }).click();
  const n = page.getByRole('textbox', { name: 'Wiederholung: Intervall' });
  await n.fill('2');
  await n.blur();
  await expect(page.getByText('1 von 7 Tagen gewählt')).toBeVisible();
  await page.getByRole('button', { name: 'Termin erstellen', exact: true }).click();
  const ev = await call<Saved>(page, 'getSavedEvent');
  expect(ev?.rrule).toContain('FREQ=WEEKLY');
  expect(ev?.rrule).toContain('INTERVAL=2');
  expect(ev?.rrule).toContain('BYDAY=MO');
});

test('A ready colour from „Farbe wählen“ is taken, stored and joins the row once', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountNewEventForm');
  await page.getByRole('button', { name: /Weitere Angaben/ }).click();
  await page.getByRole('button', { name: 'Mehr Farben' }).click();
  const sheet = page.locator('[data-color-page]'); // 5812: a page (0.1.124), no dialog
  await expect(sheet).toBeVisible();
  // The eight tones stand in the row — „Blau“ is not offered again under „Kräftig“.
  await expect(sheet.getByRole('radiogroup', { name: 'Kräftig' }).getByRole('radio', { name: 'Blau' })).toHaveCount(0);
  await sheet.getByRole('radiogroup', { name: 'Hell' }).getByRole('radio', { name: 'Rot' }).click();
  await expect(sheet.getByText('Farbe: Rot hell')).toBeVisible();
  await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/sheet.png` : undefined });
  await sheet.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(page.getByRole('radio', { name: 'Rot hell' })).toHaveAttribute('aria-checked', 'true');
  await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/form.png` : undefined, fullPage: true });
  await page.getByRole('button', { name: 'Termin erstellen', exact: true }).click();
  const ev = await call<Saved>(page, 'getSavedEvent');
  expect(ev?.color).toBe('#FCA0A7');
  const row = await call<string[] | null>(page, 'storedColorRow');
  expect(row?.filter((c) => c === '#FCA0A7')).toHaveLength(1);
});
