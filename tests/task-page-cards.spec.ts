import { test, expect, type Page } from '@playwright/test';

/**
 * The page „Neue Aufgabe“ (3694, card 5): the title open on top, every other
 * entry a card, only one open at a time. Einstellungen → Alltag → „Neue
 * Aufgabe“ decides which cards stand there when creating and in which order —
 * editing always shows them all. The gear in the header opens that card, and
 * „Zurück“ lands in the task being written.
 *
 * Measured is what a person sees: the card headers in the role tree, in their
 * order, and the title field's text after the round trip.
 *
 * Cases: `task-color-none.mount.ts` (the real editor; `neu` = a new task,
 * `gruen` = an existing one). Without contacts and time blocks the cards
 * „Einladen“ and „Zeitblock“ have nothing to show and stay away.
 */

const MOUNT = '/tests/task-color-none.mount.ts';

async function mount(page: Page, fall: 'neu' | 'gruen', before?: string): Promise<void> {
  await page.goto('/');
  await page.evaluate(
    async ({ modul, id, change }) => {
      // 3897a: Settings → Alltag runs in the core's cards module.
      await (await import('/src/app/lib/core/app-core.ts')).whenCards();
      const layout = await import('/src/app/lib/day-layout.ts');
      if (change === 'noDescription') layout.setTaskFormCardShown('description', false);
      if (change === 'colorFirst') layout.moveTaskFormCard(layout.loadDayLayout().taskForm.order.indexOf('color'), 0);
      const m = (await import(modul)) as { mountCase: (id: string, dark: boolean) => Promise<void> };
      await m.mountCase(id, false);
    },
    { modul: MOUNT, id: fall, change: before ?? '' },
  );
  await expect(page.getByRole('button', { name: 'Speichern' })).toBeVisible({ timeout: 10_000 });
}

/** The card headers on the page, top to bottom: their names without the value line. */
async function cards(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('button[aria-expanded]')]
      .filter((b) => b.closest('.inset-visible') && b.querySelector('.font-medium'))
      .map((b) => b.querySelector('.font-medium')!.textContent!.trim()),
  );
}

const ALL = ['Fälligkeitsdatum', 'Priorität', 'Liste', 'Beschreibung', 'Farbe', 'Erinnerung', 'Wiederholung', 'Wartet auf …'];

test('the cards stand in their order, only one opens at a time', async ({ page }) => {
  await mount(page, 'neu');
  expect(await cards(page)).toEqual(ALL);
  // The card headers carry `aria-controls`; the field inside an open card does not.
  const prio = page.locator('button[aria-controls]').filter({ hasText: 'Priorität' });
  const farbe = page.locator('button[aria-controls]').filter({ hasText: 'Farbe' });
  await expect(prio).toHaveAttribute('aria-expanded', 'false');
  await prio.click();
  await expect(prio).toHaveAttribute('aria-expanded', 'true');
  await farbe.click();
  await expect(farbe).toHaveAttribute('aria-expanded', 'true');
  await expect(prio).toHaveAttribute('aria-expanded', 'false');
  // A closed card says what is set: the priority always has a value.
  await expect(prio).toContainText('5 · normal');
});

test('a card switched off is missing when creating, never when editing', async ({ page }) => {
  await mount(page, 'neu', 'noDescription');
  expect(await cards(page)).toEqual(ALL.filter((c) => c !== 'Beschreibung'));
  await mount(page, 'gruen');
  expect(await cards(page)).toEqual(ALL);
});

test('the order from the settings holds when creating, not when editing', async ({ page }) => {
  await mount(page, 'neu', 'colorFirst');
  expect((await cards(page))[0]).toBe('Farbe');
  await mount(page, 'gruen');
  expect(await cards(page)).toEqual(ALL);
});

test('the gear opens „Neue Aufgabe“ in the settings, back returns to the task', async ({ page }) => {
  await mount(page, 'neu');
  const titel = page.getByRole('textbox', { name: 'Titel' });
  await titel.fill('Halb geschrieben');
  await page.getByRole('button', { name: 'Neue Aufgabe einstellen' }).click();
  const section = page.getByRole('button', { name: /^Neue Aufgabe.*10 von 10 an/ });
  await expect(section).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('switch', { name: 'Farbe' }).click();
  await expect(page.getByRole('button', { name: /^Neue Aufgabe.*9 von 10 an/ })).toBeVisible();
  await page.getByRole('button', { name: 'Zurück' }).last().click();
  await expect(titel).toHaveValue('Halb geschrieben');
  expect(await cards(page)).toEqual(ALL.filter((c) => c !== 'Farbe'));
});
