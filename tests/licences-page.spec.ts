import { test, expect } from '@playwright/test';

/**
 * The „Lizenzen" page (3640m, card 2.3.11 **P164**, building block 0.1.112).
 *
 * Rendered on its own (`licences-page.mount.ts`) against the dev server's
 * `/licences.json`:
 *   1. The intro, the search field and the three groups by origin stand there;
 *      the Aregoland group carries „Apache-2.0 · Stand …" and the source row.
 *   2. The search filters live and hides empty groups („vodo" → only the core
 *      group with vodozemac); a word without a hit says so.
 *   3. A tap opens the entry's own page: title = name, the info card
 *      (Version, Lizenz, Herkunft „Kern (WebAssembly)"), a licence card
 *      „Lizenztext: Apache-2.0" with the text in paragraphs; back returns to
 *      the list with the search kept.
 */

const MODUL = '/tests/licences-page.mount.ts';
const HOST = '#licences-page-host';

test.use({ viewport: { width: 390, height: 844 } });

test('Lizenzen: groups, search, entry page', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async (m) => { await (await import(m)).zeigen(); }, MODUL);
  const host = page.locator(HOST);

  await expect(host.getByText('Aregoland ist freie Software unter der Apache-Lizenz 2.0.', { exact: false })).toBeVisible();
  await expect(host.getByRole('heading', { name: /^Kern \(WebAssembly\) · \d+$/ })).toBeVisible({ timeout: 20_000 });
  await expect(host.getByRole('heading', { name: /^Web-App-Pakete · \d+$/ })).toBeVisible();
  await expect(host.getByRole('heading', { name: 'Aregoland', exact: true })).toBeVisible();
  await expect(host.getByText(/^Apache-2\.0 · Stand /)).toBeVisible();

  const search = host.getByPlaceholder('Baustein oder Lizenz suchen …');
  await search.fill('vodo');
  await expect(host.getByRole('heading', { name: 'Kern (WebAssembly) · 1' })).toBeVisible();
  await expect(host.getByRole('heading', { name: /^Web-App-Pakete/ })).toHaveCount(0);
  await expect(host.getByRole('heading', { name: 'Aregoland', exact: true })).toHaveCount(0);

  await search.fill('zzzzqq');
  await expect(host.getByText('Kein Baustein passt zu „zzzzqq“.')).toBeVisible();

  await search.fill('vodo');
  await host.getByRole('button', { name: /vodozemac/ }).click();
  await expect(host.getByRole('heading', { name: 'vodozemac' }).first()).toBeVisible();
  await expect(host.getByText('Kern (WebAssembly)', { exact: true })).toBeVisible();
  await expect(host.getByText('Lizenztext: Apache-2.0')).toBeVisible();
  await expect(host.getByText(/TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION/)).toBeVisible();
  await host.screenshot({ path: test.info().outputPath('licences-entry.png') });

  await host.locator('[data-device-back]').first().click();
  await expect(host.getByPlaceholder('Baustein oder Lizenz suchen …')).toHaveValue('vodo');
  await search.fill('');
  await expect(host.getByRole('heading', { name: 'Aregoland', exact: true })).toBeVisible();
  await host.screenshot({ path: test.info().outputPath('licences-list.png') });

  await page.evaluate(async (m) => { await (await import(m)).abraeumen(); }, MODUL);
});
