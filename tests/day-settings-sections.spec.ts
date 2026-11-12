import { test, expect, type Page } from '@playwright/test';

/**
 * Settings → Alltag (DaySettingsSections.tsx, 3300b/3300e; 3372f test gap).
 *
 * Measured on the real sections, read back through the real stores:
 *   S1 Tagesansicht: a card set to „Aus“ is stored off; all off warns; the
 *      children's card is not shown without a linked child
 *   S2 Wochenansicht: the column count is stored; a later start pushes the end
 *      past it; „Ganzer Tag“ appears off 0–24 and resets; a stored time block
 *      is listed with its days and hours
 *   S3 Geburtstage: a reminder rule is added and removed; an own birthday with
 *      a wrong date is refused with the reason, a right one is stored
 *   S4 Woche planen: the switch is stored
 *
 * Runs against the dev server of THIS work folder (playwright.config.ts).
 */

async function mount(page: Page, withBlock = false): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (b) => {
    let m: typeof import('./day-settings-sections.mount');
    try {
      m = await import('/tests/day-settings-sections.mount.ts');
    } catch (e) {
      throw new Error(`Mount helper not loadable — does the dev server serve this work folder? ${String(e)}`);
    }
    await m.mountDaySettings(b);
  }, withBlock);
  await expect(page.locator('#layout')).toContainText('Termine');
}

type Stored = {
  cards: Record<string, string>; order: string[]; weekPlan: boolean;
  birthdays: { show: boolean; reminders: Array<{ count: number; unit: string }> };
  days: { count: number; selectedDays: number[]; startHour: number; endHour: number };
  own: Array<{ name: string; date: string; year: number | null }>;
};
const stored = (page: Page) =>
  page.evaluate(async () => (await import('/tests/day-settings-sections.mount.ts')).stored()) as Promise<Stored>;

test('S1 a card set off is stored; all off warns; no children card without a child', async ({ page }) => {
  await mount(page);
  const layout = page.locator('#layout');
  await expect(layout.getByRole('radiogroup', { name: 'Aufgaben für deine Kinder' })).toHaveCount(0);
  await layout.getByRole('radiogroup', { name: 'Termine' }).getByRole('radio', { name: 'Aus' }).click();
  await expect.poll(async () => (await stored(page)).cards.events).toBe('off');
  await expect(layout).not.toContainText('Alle Karten sind aus');
  // 4698: „Aus Häusern" is no card any more (house tasks stand in „Aufgaben").
  await expect(layout.getByRole('radiogroup', { name: 'Aus Häusern', exact: true })).toHaveCount(0);
  for (const name of ['Essen', 'Aufgaben', 'Listen']) {
    await layout.getByRole('radiogroup', { name, exact: true }).getByRole('radio', { name: 'Aus' }).click();
  }
  await expect(layout).toContainText('Alle Karten sind aus — Alltag zeigt dann nur einen Hinweis hierher.');
});

test('S2 count, hour window and its reset are stored; a time block is listed', async ({ page }) => {
  await mount(page, true);
  const days = page.locator('#days');
  await days.getByRole('radiogroup', { name: 'Wie viele Tage nebeneinander?' }).getByRole('radio', { name: '5' }).click();
  await expect.poll(async () => (await stored(page)).days.count).toBe(5);

  await expect(days.getByRole('button', { name: 'Ganzer Tag (0–24 Uhr)' })).toHaveCount(0);
  await days.getByRole('button', { name: 'Bis' }).click();
  await page.getByRole('menuitemradio', { name: '06:00' }).click();
  await days.getByRole('button', { name: 'Von' }).click();
  await page.getByRole('menuitemradio', { name: '08:00' }).click();
  await expect.poll(async () => { const d = (await stored(page)).days; return [d.startHour, d.endHour]; }).toEqual([8, 9]);
  await days.getByRole('button', { name: 'Ganzer Tag (0–24 Uhr)' }).click();
  await expect.poll(async () => { const d = (await stored(page)).days; return [d.startHour, d.endHour]; }).toEqual([0, 24]);

  await expect(days).toContainText('Arbeit');
  await expect(days).toContainText('09:00–17:00');
  await expect(days).not.toContainText('Keine Zeitblöcke definiert');
});

test('S3 reminders are added and removed; a wrong birthday date is refused, a right one stored', async ({ page }) => {
  await mount(page);
  const bd = page.locator('#birthdays');
  const before = (await stored(page)).birthdays.reminders.length;
  await bd.getByRole('button', { name: '+ Erinnerung hinzufügen' }).click();
  await expect.poll(async () => (await stored(page)).birthdays.reminders.length).toBe(before + 1);
  await bd.getByRole('button', { name: 'Erinnerung entfernen' }).last().click();
  await expect.poll(async () => (await stored(page)).birthdays.reminders.length).toBe(before);

  await bd.getByRole('button', { name: 'Geburtstag eintragen' }).click();
  await bd.getByLabel('Name').fill('Opa Heinz');
  await bd.getByLabel('Datum').fill('31.02.1950');
  await bd.getByRole('button', { name: 'Eintragen' }).click();
  await expect(bd).toContainText('Dieses Datum gibt es nicht.');
  expect((await stored(page)).own).toEqual([]);
  await bd.getByLabel('Datum').fill('03.04.1950');
  await bd.getByRole('button', { name: 'Eintragen' }).click();
  await expect.poll(async () => (await stored(page)).own).toEqual([{ name: 'Opa Heinz', date: '04-03', year: 1950 }]);
  await expect(bd).toContainText('Opa Heinz');
});

test('S4 the week plan switch is stored', async ({ page }) => {
  await mount(page);
  const before = (await stored(page)).weekPlan;
  await page.locator('#weekplan').getByRole('switch').click();
  await expect.poll(async () => (await stored(page)).weekPlan).toBe(!before);
});
