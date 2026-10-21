import { test, expect, type Page } from '@playwright/test';
import { waitForAppCss } from './stable-box';

/**
 * 2702x — a house node's row in Haus-Einstellungen → Knoten (card 6.73, Aras
 * 2702ap): the founder names the node himself, and lets a house-wide node
 * moderate the Wünsche with a sentence that says what that releases.
 *   - the switch: founder only, house-wide only, only with Wünsche on; on →
 *     a signed founder grant, off → the grant says so;
 *   - „Umbenennen“: the sheet, the server's answer shown at once and carried
 *     into the grant; a refusal named in the sheet.
 */
const MODUL = '/tests/space-node-controls.mount.ts';

async function mount(page: Page, seed: Record<string, boolean> = {}) {
  await page.goto('/');
  const r = await page.evaluate(async ({ modul, seed }) => (await import(/* @vite-ignore */ modul)).mountNodeControls(seed), { modul: MODUL, seed });
  await waitForAppCss(page);
  return r as { me: string; nodeId: string };
}
const grants = (page: Page) => page.evaluate(async (modul) => (await import(/* @vite-ignore */ modul)).grants(), MODUL);
const host = (page: Page) => page.locator('#node-host');

test('the founder lets the node moderate the Wünsche, and takes it back', async ({ page }) => {
  await mount(page, { founder: true });
  const h = host(page);
  const sw = h.getByRole('switch', { name: 'Wünsche moderieren' });
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await expect(h.getByText('Dann werden die Wünsche dieses Hauses über diesen Knoten moderiert — den Server deines Hauses, kein Mitglied. Was dort ausgeblendet, beantwortet oder gesperrt wird, trägt im Haus den Namen „Knoten: Aregoland KZ“.')).toBeVisible();
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  let g = await grants(page);
  expect(g).toHaveLength(1);
  expect(g[0]).toMatchObject({ label: 'Aregoland KZ', moderates: true });
  expect(g[0].writeProof).toBeTruthy();
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  g = await grants(page);
  expect(g[0].moderates).toBe(false);
});

test('no switch for a scoped node, with Wünsche off, or for an admin', async ({ page }) => {
  await mount(page, { founder: true, scoped: true });
  await expect(host(page).getByRole('switch')).toHaveCount(0);
  await mount(page, { founder: true, wishesOff: true });
  await expect(host(page).getByRole('switch')).toHaveCount(0);
  await mount(page, {});
  await expect(host(page).getByRole('switch')).toHaveCount(0);
  await expect(host(page).getByRole('button', { name: 'Knoten „Aregoland KZ“ umbenennen' })).toBeVisible();
});

test('renaming: the new name at once, and in the grant', async ({ page }) => {
  await mount(page, { founder: true });
  const h = host(page);
  await h.getByRole('switch', { name: 'Wünsche moderieren' }).click();
  await expect(h.getByRole('switch', { name: 'Wünsche moderieren' })).toHaveAttribute('aria-checked', 'true');
  let body: Record<string, unknown> | null = null;
  await page.route('**/space-node-label', async (route) => {
    body = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, id: body?.node_id, label: 'KZ Neu' }) });
  });
  await h.getByRole('button', { name: 'Knoten „Aregoland KZ“ umbenennen' }).click();
  const sheet = page.getByRole('dialog', { name: 'Knoten umbenennen' });
  await expect(sheet.getByLabel('Name')).toHaveValue('Aregoland KZ');
  await sheet.getByLabel('Name').fill('  KZ Neu ');
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(h.getByTestId('node-label')).toHaveText('KZ Neu');
  expect(body).toMatchObject({ label: 'KZ Neu' });
  expect(typeof (body as unknown as { signature: unknown }).signature).toBe('string');
  await expect.poll(async () => (await grants(page))[0]?.label).toBe('KZ Neu');
  expect((await grants(page))[0].moderates).toBe(true);
});

test('renaming refused: the sheet says who may', async ({ page }) => {
  await mount(page, {});
  await page.route('**/space-node-label', (route) => route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: 'not_space_admin' }) }));
  await host(page).getByRole('button', { name: 'Knoten „Aregoland KZ“ umbenennen' }).click();
  const sheet = page.getByRole('dialog', { name: 'Knoten umbenennen' });
  await sheet.getByLabel('Name').fill('Meins');
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(sheet.getByText('Umbenennen dürfen nur der Gründer und seine Admins.')).toBeVisible();
});
