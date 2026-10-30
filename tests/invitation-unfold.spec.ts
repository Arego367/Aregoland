import { test, expect, type Page } from '@playwright/test';

/**
 * Received invitations unfold like own entries (3190a). An invitation carries
 * its series and its span (2944c #9); before 3190a the calendar put it on its
 * first day only, so a weekly choir or a three-day class trip showed up once.
 *
 * The days view (default: three days from today) is the measuring surface:
 * a daily series of three and a span over three days each stand on all three
 * days, a single invitation stands once.
 *
 * Runs against the dev server of THIS work folder (playwright.config.ts).
 */

async function mount(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    let m: typeof import('./invitation-unfold.mount');
    try {
      m = await import('/tests/invitation-unfold.mount.ts');
    } catch (e) {
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    await m.mountCalendarWithInvitations();
  });
  await page.getByRole('tab', { name: 'Woche', exact: true }).click();
}

const host = (page: Page) => page.locator('#invitation-unfold-host');

test('A received daily series stands on each of its days', async ({ page }) => {
  await mount(page);
  await expect(host(page).getByText('Chorprobe')).toHaveCount(3);
});

test('A received span stands on each day it covers', async ({ page }) => {
  await mount(page);
  await expect(host(page).getByText('Klassenfahrt')).toHaveCount(3);
});

test('A single received invitation stands once', async ({ page }) => {
  await mount(page);
  await expect(host(page).getByText('Zahnarzt')).toHaveCount(1);
});
