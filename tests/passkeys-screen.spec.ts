import { test, expect, type Page } from '@playwright/test';

/**
 * Passkeys in the vault (597cu, `Erweiterung-Passkeys-597.html`) on the real screen:
 *   - the row carries the badge „Passkey"; the filter „Passkeys" shows only those entries
 *   - the entry's card: Webseite, Benutzer, „Angelegt 02.10.2026 auf Pixel 8", the sentence
 *   - „Passkey löschen" asks twice; the entry with a password stays,
 *     an entry that was only the passkey goes with it
 */

const MODUL = '/tests/passwords-screen.mount.ts';
const host = (page: Page) => page.locator('#passwords-host');

async function mount(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (m) => (await import(m)).mountPasswords({ passkeys: true }), MODUL);
}

test('Passkeys: Schildchen, Filter, Karte, Löschen', async ({ page }) => {
  await mount(page);
  await expect(host(page).locator('li', { hasText: 'GitHub' })).toContainText('Passkey');
  await expect(host(page).locator('li', { hasText: 'Sparkasse' })).not.toContainText('Passkey');

  await host(page).getByRole('button', { name: /^Filter: / }).click();
  await page.getByRole('menuitem', { name: 'Passkeys', exact: true }).click();
  await expect(host(page).locator('li')).toHaveCount(2);
  await expect(host(page).locator('li', { hasText: 'Sparkasse' })).toHaveCount(0);

  await host(page).getByRole('button', { name: /^GitHub/ }).first().click();
  // 4873 (0.1.120): on a wide window the entry stands as a column of the Tresor (a named region).
  const view = page.getByRole('dialog', { name: 'GitHub' }).or(page.getByRole('region', { name: 'GitHub' }));
  await expect(view.getByText('aras-wilkat').last()).toBeVisible();
  await expect(view.getByText('02.10.2026 auf Pixel 8')).toBeVisible();
  await expect(view.getByText('Ein Passkey hat nichts zum Anzeigen oder Kopieren. Er meldet dich nur bei github.com an, auf keiner anderen Seite.')).toBeVisible();
  await view.getByRole('button', { name: 'Löschen' }).click();
  const ask = page.getByRole('alertdialog');
  await expect(ask).toContainText('Passkey für github.com löschen?');
  await expect(ask).toContainText('github.com merkt das nicht.');
  await expect(ask).not.toContainText('Dieses Konto hat kein Passwort.');
  await ask.getByRole('button', { name: 'Löschen' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: /löschen/i }).last().click();
  await expect.poll(() => page.evaluate(async (m) => (await import(m)).passkeyCount(), MODUL)).toBe(1);
  await expect(view.getByText('02.10.2026 auf Pixel 8')).toHaveCount(0);
  await view.getByRole('button', { name: 'Schließen' }).first().click();
  expect(await page.evaluate(async (m) => (await import(m)).names(), MODUL)).toContain('GitHub');

  // A passkey-only entry goes with its passkey — and the question says it has no password.
  await host(page).getByRole('button', { name: /^webauthn\.io/ }).click();
  const only = page.getByRole('dialog', { name: 'webauthn.io' }).or(page.getByRole('region', { name: 'webauthn.io' }));
  await only.getByRole('button', { name: 'Löschen' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('Dieses Konto hat kein Passwort.');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Löschen' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: /löschen/i }).last().click();
  await expect.poll(() => page.evaluate(async (m) => (await import(m)).names(), MODUL)).not.toContain('webauthn.io');
});
