import { test, expect, type Page } from '@playwright/test';

/**
 * The one task window, third round (4894, card 0.1.119 „Aras 4894 (Fassung
 * 2 …)"): „Für wen" is one row that opens, with me as its first row and „Name
 * suchen" from more than 8 people; the last tick stays; reminders are rows
 * as at the appointment; „Wartet auf …" can be searched; „Aufgabe bearbeiten"
 * ends in Löschen · Duplizieren over a full-width „Speichern", and
 * „Duplizieren" makes the page „Neue Aufgabe" with „ (Kopie)".
 *
 * Cases: `task-color-none.mount.ts` (`leute`, `kopie`).
 */

const MOUNT = '/tests/task-color-none.mount.ts';

async function mount(page: Page, id: 'leute' | 'kopie'): Promise<void> {
  await page.goto('/');
  await page.evaluate(
    async ({ modul, id }) => {
      const m = (await import(modul)) as { mountCase: (id: string, dark: boolean) => Promise<void> };
      await m.mountCase(id, false);
    },
    { modul: MOUNT, id },
  );
  await expect(page.getByRole('heading', { name: id === 'kopie' ? 'Aufgabe bearbeiten' : 'Neue Aufgabe' })).toBeVisible({ timeout: 10_000 });
}

const saved = (page: Page, name: 'taskSaved' | 'taskCopied') =>
  page.evaluate((n) => ((window as unknown as Record<string, unknown[]>)[n] ?? []) as Record<string, unknown>[], name);

test('Für wen: one row, me first, the search from more than 8, the last tick stays', async ({ page }) => {
  await mount(page, 'leute');
  await expect(page.getByRole('heading', { name: 'Für wen' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Was', exact: true })).toBeVisible();
  await expect(page.getByText('Nur du', { exact: true })).toBeVisible();
  await expect(page.getByText('Du · 1 von 11')).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Ich mache selbst mit' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Ändern' }).click();
  const list = page.getByRole('group', { name: 'Für wen' });
  const me = list.getByRole('checkbox').first();
  await expect(me).toHaveAccessibleName(/\(du\)$/);
  await expect(me).toHaveAttribute('aria-checked', 'true');
  // Alone, my tick cannot be taken off (`requireOne`).
  await expect(me).toBeDisabled();
  const search = page.getByRole('searchbox', { name: 'Name suchen' });
  await search.fill('em');
  await expect(list.getByRole('checkbox')).toHaveCount(1);
  await list.getByRole('checkbox', { name: 'Emma' }).click();
  await search.fill('zz');
  await expect(page.getByText('Niemand passt zu „zz“.')).toBeVisible();
  await page.getByRole('button', { name: 'Fertig' }).click();
  await expect(page.getByText('Du, Emma · 2 von 11')).toBeVisible();
  await page.getByRole('button', { name: 'Aufgabe erstellen' }).click();
  const [patch] = await saved(page, 'taskSaved');
  expect(patch.invitedMemberIds).toHaveLength(1);
  expect(patch.includeSelf).toBe(true);
});

test('reminders: rows with their time, added and removed; the line says how many', async ({ page }) => {
  await mount(page, 'kopie');
  // 5267: „Erinnerung" stands open under „Wann", no longer in „Weitere Angaben".
  await expect(page.getByRole('textbox', { name: 'Uhrzeit' })).toHaveCount(2);
  await page.getByRole('button', { name: 'Erinnerung hinzufügen' }).click();
  await expect(page.getByRole('textbox', { name: 'Uhrzeit' })).toHaveCount(3);
  await page.getByRole('button', { name: 'Entfernen' }).first().click();
  await page.getByRole('button', { name: 'Entfernen' }).first().click();
  await expect(page.getByRole('textbox', { name: 'Uhrzeit' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  const [patch] = await saved(page, 'taskSaved');
  expect(patch.reminders).toEqual([{ atMinutes: 540, channel: 'push' }]);
  expect(patch.reminder).toEqual({ atMinutes: 540, channel: 'push' });
});

test('Wartet auf: the opened list can be searched', async ({ page }) => {
  await mount(page, 'kopie');
  await page.getByRole('button', { name: /^Weitere Angaben/ }).click();
  // 5267: the picker stands under „Hängt von etwas ab" → „Wartet auf eine Aufgabe oder einen Termin".
  for (const name of ['Hängt von etwas ab', 'Wartet auf eine Aufgabe oder einen Termin']) {
    const sw = page.getByRole('switch', { name });
    if ((await sw.getAttribute('aria-checked')) !== 'true') await sw.click();
  }
  await page.getByRole('button', { name: '+ Aufgabe, Eintrag oder Termin wählen …' }).click();
  const search = page.getByRole('searchbox', { name: 'Suchen …' });
  await expect(search).toBeFocused();
  await search.fill('mü');
  await expect(page.getByRole('menuitemradio')).toHaveCount(1);
  await search.fill('xyz');
  await expect(page.getByText('Nichts passt zu „xyz“.')).toBeVisible();
});

test('Aufgabe bearbeiten: Löschen · Duplizieren, Speichern under them; the copy is a new task', async ({ page }) => {
  await mount(page, 'kopie');
  const del = page.getByRole('button', { name: 'Löschen' });
  const dup = page.getByRole('button', { name: 'Duplizieren' });
  const save = page.getByRole('button', { name: 'Speichern', exact: true });
  const [d, c, s] = await Promise.all([del.boundingBox(), dup.boundingBox(), save.boundingBox()]);
  expect(Math.abs(d!.y - c!.y)).toBeLessThan(2);
  expect(s!.y).toBeGreaterThan(d!.y + d!.height - 1);
  expect(s!.width).toBeGreaterThan(d!.width + c!.width);
  await dup.click();
  await expect(page.getByRole('heading', { name: 'Neue Aufgabe' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Titel' })).toHaveValue('Brot holen (Kopie)');
  await expect(page.getByRole('button', { name: 'Duplizieren' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Aufgabe erstellen' }).click();
  const [copy] = await saved(page, 'taskCopied');
  expect(copy.title).toBe('Brot holen (Kopie)');
  expect(copy.description).toBe('Vollkorn, beim Baecker in der Hauptstrasse.');
  expect(await saved(page, 'taskSaved')).toHaveLength(0);
});

test('at 320 px the three buttons keep their words on one line each', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await mount(page, 'kopie');
  for (const name of ['Löschen', 'Duplizieren', 'Speichern']) {
    const box = await page.getByRole('button', { name, exact: true }).evaluate((el) => ({
      over: el.scrollWidth > el.clientWidth + 1,
      tall: el.getBoundingClientRect().height > 52,
    }));
    expect(box, name).toEqual({ over: false, tall: false });
  }
});
