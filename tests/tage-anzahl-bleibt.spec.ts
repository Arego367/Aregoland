/**
 * The „Tage" count stays what the person set (3488). Until 3382ce a day tapped
 * in „Monat" opened that one day by SAVING a count of 1 — the person's own
 * count (here 4) was gone for good, and the „Tage" view came back with one
 * column from then on. Now the one-day jump holds for this visit only: the
 * stored count is untouched, the „Tage" tab shows the saved count again, and
 * a fresh calendar (next app start) does too. Real calendar screen over
 * `alltag-wischen.mount.ts`.
 */
import { test, expect, type Page } from '@playwright/test';

const KEY = 'aregoland_calendar_days_config';
const OWN = { count: 4, selectedDays: [0, 1, 2, 3, 4, 5, 6], startHour: 0, endHour: 24 };

async function mount(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const m = (await import('/tests/alltag-wischen.mount.ts')) as unknown as Record<string, () => Promise<void>>;
    await m.mountCalendar();
  });
}

async function storedCount(page: Page): Promise<number> {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null')?.count, KEY);
}

test('Tage: a day tapped in Monat leaves the own count standing', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-10-14T12:00:00') });
  await page.goto('/');
  await page.clock.resume();
  await page.evaluate(({ key, cfg }) => localStorage.setItem(key, JSON.stringify(cfg)), { key: KEY, cfg: OWN });
  await mount(page);

  await page.getByRole('tab', { name: 'Woche', exact: true }).click();
  await expect(page.locator('[data-day-col]')).toHaveCount(4);

  // Monat → one day: that day alone, but nothing written.
  await page.getByRole('tab', { name: 'Monat', exact: true }).click();
  const tag = await page.evaluate(() =>
    new Date(2026, 9, 21).toLocaleDateString('de', { weekday: 'long', day: 'numeric', month: 'long' }));
  await page.getByRole('button', { name: tag, exact: true }).click();
  await expect(page.locator('[data-day-col]')).toHaveCount(1);
  expect(await storedCount(page), 'the Monat jump overwrote the stored count').toBe(4);

  // The view picker brings the own count back.
  await page.getByRole('tab', { name: 'Monat', exact: true }).click();
  await page.getByRole('tab', { name: 'Woche', exact: true }).click();
  await expect(page.locator('[data-day-col]')).toHaveCount(4);

  // And so does the next start of the calendar.
  await page.getByRole('tab', { name: 'Monat', exact: true }).click();
  await page.getByRole('button', { name: tag, exact: true }).click();
  await mount(page);
  await page.getByRole('tab', { name: 'Woche', exact: true }).click();
  await expect(page.locator('[data-day-col]')).toHaveCount(4);
  expect(await storedCount(page)).toBe(4);
});
