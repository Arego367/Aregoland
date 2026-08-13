import { test, expect, type Page } from '@playwright/test';
import { waitForAppCss } from './stable-box';

/**
 * Die Geräte-Liste zeigt den EIGENEN Profil-Cluster (Aufgabe 1131l,
 * `2 Mein Konto Modul.md` 2.7.14), am echt gerenderten `CloudDeviceBackupTab`.
 *
 * Der Befund, den dieser Test festnagelt: die Liste filterte roh mit
 * `!isSeparated`. Aus Sicht eines ABGESPALTENEN Profils ist dieser Filter
 * invertiert — er warf dessen eigene Zeile weg und behielt die des Haupt-Kontos.
 * Ein abgespaltenes Profil sah damit immer die fremden Geräte samt Namen,
 * Online-Zustand und Knöpfen. Nicht der Abgleich war da kaputt, sondern die
 * Trennung (2.7.4) — und in der Oberfläche ist das Ansehen selbst der Schaden,
 * darum reicht es nicht, dass der Server die Aktionen mit 403 abweist.
 *
 * Von Hand ist der Fall kaum herstellbar (ein abgespaltenes Profil braucht
 * FSK 18 und ein bestätigtes Gerät, und die Stufe kann seit 1056 niemand selbst
 * setzen) — genau darum steht er hier.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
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

function list(page: Page) {
  return page.locator('#device-list-host');
}

test('normales Gerät sieht seinen Haupt-Cluster', async ({ page }) => {
  await mount(page, [row(OWN), row(SIBLING)]);
  await expect(list(page).getByText(OWN_NAME)).toBeVisible();
  await expect(list(page).getByText(SIBLING_NAME)).toBeVisible();
});

test('abgespaltenes Profil sieht NUR sich selbst, nie das Haupt-Konto', async ({ page }) => {
  await mount(page, [row(OWN, true), row(SIBLING)]);
  // Das eigene Gerät steht da …
  await expect(list(page).getByText(OWN_NAME)).toBeVisible();
  // … und das fremde Haupt-Konto-Gerät kommt NIRGENDS im Bildschirm vor.
  await expect(list(page).getByText(SIBLING_NAME)).toHaveCount(0);
});

test('Antwort ohne das eigene Gerät zeigt keine fremde Liste', async ({ page }) => {
  // Entferntes Gerät: die Antwort handelt nicht (mehr) von ihm. Eine Liste, für
  // die es nicht einstehen kann, zeigt es nicht (2.7.14).
  await mount(page, [row(SIBLING)]);
  await expect(list(page).getByText(SIBLING_NAME)).toHaveCount(0);
});

test('Registry nicht erreichbar: keine erfundene Liste', async ({ page }) => {
  await mount(page, 'offline');
  await expect(list(page).getByText(SIBLING_NAME)).toHaveCount(0);
});
