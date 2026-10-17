import { test, expect, type Page, type Route } from '@playwright/test';

/**
 * „Deine Geräte" — the browser extensions (VaultDeviceList, 597am, card 13.8;
 * 3372d test gap).
 *
 * Measured: nothing stands while the account has no extension; each extension
 * is its own row (an unnamed one is „Browser-Erweiterung") saying it only
 * reads; removing asks twice, sends ONE signed unlink for exactly that device,
 * confirms with a toast and the row goes; a refusal for an unverified device
 * says why, any other failure says to try again — and the row stays.
 *
 * The server's /identity/* answers come from page.route. Runs against the dev
 * server of THIS work folder (playwright.config.ts).
 */

const HOST = '#vault-devices-host';
type Dev = { device_id: string; device_name?: string; last_seen_at?: string | null };

/** How the server answers the unlink: a status and a body. */
type Answer = { status: number; json?: unknown; body?: string };

async function mount(page: Page, devices: Dev[], unlink: Answer = { status: 200, json: { ok: true } }) {
  const state = { devices, unlinks: [] as Array<Record<string, unknown>> };
  await page.route('**/identity/list', (r) => r.fulfill({ status: 200, json: { vault_devices: state.devices } }));
  await page.route('**/identity/unlink-vault', async (r: Route) => {
    const body = r.request().postDataJSON() as Record<string, unknown>;
    state.unlinks.push(body);
    if (unlink.status === 200) state.devices = state.devices.filter((d) => d.device_id !== body.target_device_id);
    await r.fulfill(unlink);
  });
  await page.goto('/');
  await page.evaluate(async () => {
    let m: typeof import('./vault-device-list.mount');
    try {
      m = await import('/tests/vault-device-list.mount.ts');
    } catch (e) {
      throw new Error(`Mount helper not loadable — does the dev server serve this work folder? ${String(e)}`);
    }
    await m.mountVaultDevices();
  });
  return state;
}

async function removeVia(page: Page, rowName: string) {
  await page.locator(HOST).getByRole('button', { name: rowName, exact: true }).click();
  await page.locator(HOST).getByRole('button', { name: 'Entfernen', exact: true }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText(`„${rowName}“ entfernen?`);
  await dialog.getByRole('button', { name: 'Entfernen', exact: true }).click();
  await expect(dialog).toContainText('Bist du sicher?');
  await dialog.getByRole('button', { name: /^Ja, / }).click();
}

test('no extension: nothing stands', async ({ page }) => {
  await mount(page, []);
  await page.waitForTimeout(500);
  expect((await page.locator(HOST).innerText()).trim()).toBe('');
});

test('each extension is its own row, an unnamed one is generic, and it only reads', async ({ page }) => {
  await mount(page, [{ device_id: 'VX-1', device_name: 'Chrome-Erweiterung' }, { device_id: 'VX-2' }]);
  await expect(page.locator(HOST).getByRole('button', { name: 'Chrome-Erweiterung', exact: true })).toBeVisible();
  await expect(page.locator(HOST).getByRole('button', { name: 'Browser-Erweiterung', exact: true })).toBeVisible();
  await page.locator(HOST).getByRole('button', { name: 'Chrome-Erweiterung', exact: true }).click();
  await expect(page.locator(HOST)).toContainText('Liest nur deinen Tresor');
  await expect(page.locator(HOST)).toContainText('kann nichts ändern');
});

test('removing asks twice, unlinks exactly that device, toasts and drops the row', async ({ page }) => {
  const state = await mount(page, [{ device_id: 'VX-1', device_name: 'Chrome-Erweiterung' }, { device_id: 'VX-2', device_name: 'Firefox-Erweiterung' }]);
  await removeVia(page, 'Chrome-Erweiterung');
  await expect.poll(() => state.unlinks.length).toBe(1);
  expect(state.unlinks[0].target_device_id).toBe('VX-1');
  expect(state.unlinks[0].eudi_hash).toBe('eudi-anchor-vault-list');
  expect(typeof state.unlinks[0].signature).toBe('string');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __toasts: string[] }).__toasts)).toContain('„Chrome-Erweiterung“ entfernt');
  await expect(page.locator(HOST).getByRole('button', { name: 'Chrome-Erweiterung', exact: true })).toHaveCount(0);
  await expect(page.locator(HOST).getByRole('button', { name: 'Firefox-Erweiterung', exact: true })).toBeVisible();
});

test('an unverified device is told why, and the row stays', async ({ page }) => {
  await mount(page, [{ device_id: 'VX-1', device_name: 'Chrome-Erweiterung' }],
    { status: 403, json: { error: 'device_not_verified' } });
  await removeVia(page, 'Chrome-Erweiterung');
  await expect(page.locator(HOST)).toContainText('Erweiterungen kann nur ein per EUDI bestätigtes Gerät hinzufügen oder entfernen.');
  await expect(page.locator(HOST).getByRole('button', { name: 'Chrome-Erweiterung', exact: true })).toBeVisible();
});

test('any other failure says to try again', async ({ page }) => {
  await mount(page, [{ device_id: 'VX-1', device_name: 'Chrome-Erweiterung' }],
    { status: 500, body: 'boom' });
  await removeVia(page, 'Chrome-Erweiterung');
  await expect(page.locator(HOST)).toContainText('Die Erweiterung konnte nicht entfernt werden.');
});
