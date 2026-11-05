import { test, expect, type Page } from '@playwright/test';
import { waitForAppCss } from './stable-box';

/**
 * A guest sees the house cloud, read-only (3248g, `10 Cloud Module.md` 10.7,
 * scenario P20) — at the REALLY rendered tab with the rights SpacesScreen hands
 * it for the role (`houseCloudRights`):
 *   - guest: the top folder stands there and opens, the empty folder says the
 *     read hint; no „Neu“ and no „Aktionen für …“ menu;
 *   - member: the same folder WITH „Neu“ and the row menu (so the guest case is
 *     not green because the selectors find nothing).
 *
 * Measured mutants, each red on the guest case only:
 *   the tab returns early without write right (pre-3248g, shipped:
 *   tests/mutants/tests/space-cloud-guest-read.spec.ts.patch)
 *   `canWrite: true` for every role in houseCloudRights
 *
 * Runs against the dev server of THIS work folder (playwright.config.ts).
 */
const MODUL = '/tests/space-cloud-guest-read.mount.ts';

async function mount(page: Page, role: string): Promise<void> {
  await page.goto('/');
  await page.evaluate(async ({ modul, role }) => {
    const m = await import(/* @vite-ignore */ modul);
    await m.mountHouseCloud(role);
  }, { modul: MODUL, role });
  await waitForAppCss(page);
}

const host = (page: Page) => page.locator('#house-cloud-host');

test('a guest sees the house cloud, read-only', async ({ page }) => {
  await mount(page, 'guest');
  const h = host(page);
  await expect(h.getByText('Fotos Sommerfest', { exact: true })).toBeVisible();
  await expect(h.getByRole('button', { name: 'Neu' })).toHaveCount(0);
  await expect(h.getByRole('button', { name: 'Aktionen für Fotos Sommerfest' })).toHaveCount(0);
  await h.getByText('Fotos Sommerfest', { exact: true }).click();
  await expect(h.getByText('Hier landen Dateien, die das Haus teilt. Aktuell ist noch nichts abgelegt.')).toBeVisible();
  await expect(h.getByRole('button', { name: 'Neu' })).toHaveCount(0);
});

test('a member sees the same folder with „Neu“ and the row menu', async ({ page }) => {
  await mount(page, 'member');
  const h = host(page);
  await expect(h.getByText('Fotos Sommerfest', { exact: true })).toBeVisible();
  await expect(h.getByRole('button', { name: 'Neu' })).toBeVisible();
  await expect(h.getByRole('button', { name: 'Aktionen für Fotos Sommerfest' })).toBeVisible();
});
