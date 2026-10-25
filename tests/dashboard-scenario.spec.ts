import { test, expect, type Page } from '@playwright/test';

/**
 * 3733d: the test-device scenario `connection.dashboard` (card 3, whole card)
 * runs green in a real page — once on a device that stored nothing of the
 * start page yet, once on one with its own tiles, columns and start screen —
 * and the stored values are exactly what they were before it ran (a key that
 * was not there is not there after).
 */

async function open(page: Page): Promise<void> {
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/identity/revocation-check', (r) => r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }));
  await page.route('**/identity/suspension-check', (r) => r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }));
  await page.goto('/');
  await page.evaluate(async () => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Startseite Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
  });
}

/** The start page's own keys of this device, raw (`null` = not there). */
const stored = (page: Page) => page.evaluate(async () => {
  const { loadIdentity } = await import('/src/app/auth/identity.ts');
  const d = await import('/src/app/lib/dashboard-tiles.ts');
  const device = loadIdentity()?.deviceId ?? '';
  return JSON.stringify([
    localStorage.getItem(d.DASHBOARD_TILES_PREFIX + device),
    localStorage.getItem(d.DASHBOARD_COLUMNS_PREFIX + device),
    localStorage.getItem('aregoland_start_screen'),
  ]);
});

const runScenario = (page: Page) => page.evaluate(async () => {
  const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
  const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.dashboard');
  if (!s) return 'missing';
  const ctl = new AbortController();
  let at = '';
  try {
    await s.run({ role: 'test', signal: ctl.signal, step: async (name, fn) => { at = name; return fn(); } });
    return 'green';
  } catch (err) {
    return `${at}: ${(err as Error).message}`;
  }
});

test('dashboard: green on a device that stored nothing, and nothing is stored after', async ({ page }) => {
  test.setTimeout(90_000);
  await open(page);
  const before = await stored(page);
  expect(before).toBe(JSON.stringify([null, null, null]));
  expect(await runScenario(page)).toBe('green');
  expect(await stored(page)).toBe(before);
});

test('dashboard: green on a device with its own choices, and they come back as they were', async ({ page }) => {
  test.setTimeout(90_000);
  await open(page);
  await page.evaluate(async () => {
    const d = await import('/src/app/lib/dashboard-tiles.ts');
    const s = await import('/src/app/lib/start-screen.ts');
    d.saveDashboardTilePrefs(d.loadDashboardTilePrefs().map((p) => (p.id === 'cooking' ? { ...p, visible: false } : p)));
    d.saveDashboardColumns(3);
    s.saveStartScreen('menschen');
  });
  const before = await stored(page);
  expect(JSON.parse(before)).not.toContain(null);
  expect(await runScenario(page)).toBe('green');
  expect(await stored(page)).toBe(before);
});
