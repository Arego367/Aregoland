import { test, expect, type Page } from '@playwright/test';
import { waitForAppCss } from './stable-box';

/**
 * The Geräte page in its new shape (4225y, sheet Nest-Wolke-4225.html,
 * designer 4225ae; card 10.12), on the really rendered CloudDeviceBackupTab:
 *
 *   1. ONE frame with a row per device, „Gerät verbinden" at its bottom; the
 *      three ways only after the tap, „Abbrechen" closes them again. No box
 *      „Automatischer Abgleich", no „Dein Nest".
 *   2. Tempo and Vorrang are ONE collapsed card „Übertragung".
 *   3. A row opens the device's own page with ONE open card „Einstellungen"
 *      (name, Behalten / Nur Vorschau); back leads to the list.
 *
 * Mount and seed as in device-list-cluster.spec.ts (the registry answer is a
 * stub on /identity/list).
 *
 * Runs as:  npx playwright test tests/geraete-page.spec.ts
 */

const OWN = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const SIBLING = 'b2b2b2b2b2b2b2b2b2b2b2b2';

/** Namen, an denen der Test eigenes und fremdes Gerät auseinanderhält. */
const OWN_NAME = 'Eigenes Pruefgeraet Zwoelf';
const SIBLING_NAME = 'Fremdes Hauptkonto Geraet';

interface Row { device_id: string; is_separated?: boolean }
const row = (device_id: string, is_separated = false): Row => ({ device_id, is_separated });

/**
 * Identität, Hash und Namen VOR dem App-Start legen. Die App ruft beim Booten
 * `initAccountDevices()` → `refreshOwnDeviceProfile()`; wer danach seedet,
 * bekommt für das eigene Gerät den selbst erkannten Namen („Linux-PC") statt
 * des gesetzten und kann eigenes und fremdes nicht mehr unterscheiden.
 */
async function seed(page: Page): Promise<void> {
  await page.addInitScript(([own, sibling, ownName, siblingName]) => {
    localStorage.setItem('aregoland_identity', JSON.stringify({
      deviceId: own,
      publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
      keyType: 'jwk',
      displayName: 'Prüf-Gerät',
      createdAt: '2026-01-01T00:00:00.000Z',
    }));
    localStorage.setItem('aregoland_eudi_hash', 'hash-1131l');
    // Steckbrief DIESES Geräts — `refreshOwnDeviceProfile` behält einen schon
    // gesetzten Namen und überschreibt ihn nicht mit dem erkannten.
    localStorage.setItem('aregoland_own_device_profile', JSON.stringify({
      name: ownName, kind: 'desktop', profileAt: '2026-01-01T00:00:00.000Z',
    }));
    // Lokaler Konto-Geräte-Roster: von dort holen die Zeilen ihren Anzeige-Namen
    // (device-directory.ts), NICHT aus dem `device_name` der Server-Antwort.
    const entry = (deviceId: string, name: string) => ({
      deviceId, publicKeyJwk: {}, isMain: false,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name, kind: 'desktop', profileAt: '2026-01-01T00:00:00.000Z',
    });
    localStorage.setItem('aregoland_account_devices', JSON.stringify({
      [own]: entry(own, ownName),
      [sibling]: entry(sibling, siblingName),
    }));
  }, [OWN, SIBLING, OWN_NAME, SIBLING_NAME] as const);
}

async function mount(page: Page, rows: Row[] | 'offline'): Promise<void> {
  await seed(page);
  await page.route('**/identity/list', async (route) => {
    if (rows === 'offline') { await route.abort(); return; }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        linked_identities: rows.map((r) => ({
          device_id: r.device_id,
          is_separated: !!r.is_separated,
          device_name: null,
          created_at: '2026-01-01T00:00:00.000Z',
          last_seen_at: '2026-01-01T00:00:00.000Z',
        })),
      }),
    });
  });
  await page.goto('/');
  await page.evaluate(async () => {
    let m: typeof import('./device-list-cluster.mount');
    try {
      m = await import('/tests/device-list-cluster.mount.ts');
    } catch {
      m = await import('/tests/device-list-cluster.mount');
    }
    await m.mountDeviceList();
  });
  await waitForAppCss(page);
}


const host = (page: Page) => page.locator('#device-list-host');

test('one frame, „Gerät verbinden" inside it, one card „Übertragung"', async ({ page }) => {
  await mount(page, [row(OWN), row(SIBLING)]);
  const h = host(page);
  await expect(h.getByRole('button', { name: `${OWN_NAME} öffnen` })).toBeVisible();
  await expect(h.getByRole('button', { name: `${SIBLING_NAME} öffnen` })).toBeVisible();
  await expect(h.getByText('Automatischer Abgleich')).toHaveCount(0);
  await expect(h.getByText('Dein Nest')).toHaveCount(0);
  await expect(h.getByText('Code des anderen Geräts scannen')).toHaveCount(0);
  await h.getByRole('button', { name: 'Gerät verbinden' }).click();
  await expect(h.getByText('Code des anderen Geräts scannen')).toBeVisible();
  await h.getByRole('button', { name: 'Abbrechen' }).last().click();
  await expect(h.getByText('Code des anderen Geräts scannen')).toHaveCount(0);

  const transfer = h.getByRole('button', { name: /Übertragung/ });
  await expect(transfer).toHaveAttribute('aria-expanded', 'false');
  await transfer.click();
  await expect(h.getByText('Übertragungs-Tempo')).toBeVisible();
  await expect(h.getByText('Vorrang beim Übertragen')).toBeVisible();
});

test('a device has its own page with one open card „Einstellungen"', async ({ page }) => {
  await mount(page, [row(OWN), row(SIBLING)]);
  const h = host(page);
  await h.getByRole('button', { name: `${SIBLING_NAME} öffnen` }).click();
  await expect(h.getByRole('heading', { name: 'Einstellungen' })).toBeVisible();
  await expect(h.getByText('Geräte-Name')).toBeVisible();
  await expect(h.getByRole('radio', { name: /Behalten/ })).toBeVisible();
  await expect(h.getByRole('button', { name: `${OWN_NAME} öffnen` })).toHaveCount(0);
  await h.getByRole('button', { name: /Zurück/ }).first().click();
  await expect(h.getByRole('button', { name: `${OWN_NAME} öffnen` })).toBeVisible();
});
