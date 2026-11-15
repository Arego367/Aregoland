import { test, expect } from '@playwright/test';

/**
 * The test mode's screens as a person sees them (3461ac, designer sheet
 * Testumgebung-3461): a taken role says by whom and cannot be taken; the test
 * run shows the role, what runs, and per category how it went — in words.
 */

const MODUL = '/tests/testmode-screens.mount.ts';

test.use({ viewport: { width: 390, height: 844 } });

// The run's round counts the partners before each scenario; since 3924a a
// refused list is asked again for up to 35 s — the dev server has no test
// server behind it, so the first scenario would come after the waits here.
// The test server's answer for a role without partners (specs below route their own).
test.beforeEach(async ({ page }) => {
  await page.route('**/testgeraete/partner', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ role: 'kind', partners: [] }) }));
});

test('Rollenwahl: frei, vergeben mit Gerät, gesperrt', async ({ page }) => {
  await page.route('**/testgeraete/rollen', (route) => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ roles: [
      { role: 'kind', label: 'Kind', taken: true, device: 'Galaxy A17' },
      { role: 'elternteil', label: 'Elternteil', taken: false, device: null },
    ] }),
  }));
  await page.goto('/');
  await page.evaluate(async (m) => { await (await import(m)).mountRolePick(); }, MODUL);
  await expect(page.getByRole('heading', { name: 'Testrolle wählen' })).toBeVisible();
  await expect(page.getByText('Vergeben – Galaxy A17')).toBeVisible();
  await expect(page.getByText('Frei')).toBeVisible();
  const buttons = page.getByRole('button', { name: 'Übernehmen' });
  await expect(buttons.nth(0)).toBeDisabled();
  await expect(buttons.nth(1)).toBeEnabled();
  // 3653c: no way back to a real app — the test app is its own.
  await expect(page.getByText('Zurück zur echten App')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('rolle.png') });
});

test('Rollenwahl: der Testserver antwortet nicht → der Grund und ein neuer Versuch', async ({ page }) => {
  await page.route('**/testgeraete/rollen', (route) => route.fulfill({ status: 503, body: '' }));
  await page.goto('/');
  await page.evaluate(async (m) => { await (await import(m)).mountRolePick(); }, MODUL);
  await expect(page.getByText('Die Rollen sind gerade nicht zu holen')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
});

test('Testlauf: Rolle, Anhalten, und die Verbindung ging', async ({ page }) => {
  await page.route('**/version', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ buildCommit: 'abc123' }) }));
  await page.goto('/');
  await page.evaluate(async (m) => { await (await import(m)).mountRunScreen(); }, MODUL);
  await expect(page.getByText('Kind', { exact: true })).toBeVisible();
  await expect(page.getByText(/^Ging · /)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('Verbindung', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Anhalten' }).click();
  await expect(page.getByText('Angehalten')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Weiter' })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('testlauf.png') });
  await page.evaluate(async (m) => { (await import(m)).abraeumen(); }, MODUL);
});

test('Testprofile: Liste, Name schon vergeben, Löschen fragt zweimal (3461ck)', async ({ page }) => {
  await page.route('**/version', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ buildCommit: 'abc123' }) }));
  await page.route('**/testgeraete/profile', (route) => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ role: 'kind', profiles: [{ name: 'Morgens', savedAt: 1792400000000 }] }),
  }));
  await page.goto('/');
  await page.evaluate(async (m) => { await (await import(m)).mountRunScreen(); }, MODUL);
  await page.getByRole('button', { name: /Testprofil/ }).click();
  await expect(page.getByRole('heading', { name: 'Testprofile' })).toBeVisible();
  await expect(page.getByText('Gespeicherte Profile · Kind')).toBeVisible();
  await expect(page.getByText('Morgens')).toBeVisible();
  await page.getByRole('button', { name: 'Aktuellen Stand speichern' }).click();
  await page.getByLabel('Name').fill('Morgens');
  await expect(page.getByText('Ein Profil mit diesem Namen gibt es schon – Speichern ersetzt es.')).toBeVisible();
  await expect(page.getByText('Das Profil liegt lesbar auf unserem Testserver, bis du es löschst oder dein Testkonto gelöscht wird. Nur dein Testkonto sieht es.')).toBeVisible();
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  await page.getByRole('button', { name: '„Morgens“ löschen' }).click();
  await expect(page.getByText('„Morgens“ löschen?')).toBeVisible();
  await page.getByRole('button', { name: 'Löschen', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Ja, löschen' })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('profile.png') });
  await page.evaluate(async (m) => { (await import(m)).abraeumen(); }, MODUL);
});

test('Testlauf: der Testserver antwortet falsch → Ging nicht, mit Schritt und Grund', async ({ page }) => {
  await page.route('**/version', (route) => route.fulfill({ status: 502, body: '' }));
  await page.goto('/');
  await page.evaluate(async (m) => { await (await import(m)).mountRunScreen(); }, MODUL);
  await expect(page.getByText(/^Ging nicht · seit /)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('Antwort prüfen: HTTP 502')).toBeVisible();
  await page.evaluate(async (m) => { (await import(m)).abraeumen(); }, MODUL);
});

test('Rolle beim Start: vom Testserver freigegeben → Rollenwahl mit Hinweis (3461dz)', async ({ page }) => {
  await page.route('**/testgeraete/partner', (route) => route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: 'no_role' }) }));
  await page.route('**/testgeraete/rollen', (route) => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ roles: [{ role: 'kind2', label: 'Zweites Kind', taken: false, device: null }] }),
  }));
  await page.goto('/');
  const state = await page.evaluate(async (m) => (await import(m)).checkRoleAndPick('kind2'), MODUL);
  expect(state).toBe('lost');
  await expect(page.getByText('Der Testserver hat die Rolle „Zweites Kind“ wieder freigegeben. Dieses Gerät hält sie nicht mehr. Wähle eine Rolle.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Testrolle wählen' })).toBeVisible();
});

test('Rolle beim Start: der Testserver gibt sie noch → kein Hinweis; keine Antwort → läuft wie bisher (3461dz)', async ({ page }) => {
  let answer: 'holds' | 'other' | 'down' = 'holds';
  await page.route('**/testgeraete/partner', (route) => answer === 'down'
    ? route.fulfill({ status: 502, body: '' })
    : route.fulfill({ contentType: 'application/json', body: JSON.stringify({ role: answer === 'holds' ? 'kind2' : 'freund', partners: [] }) }));
  await page.goto('/');
  expect(await page.evaluate(async (m) => (await import(m)).checkRoleAndPick('kind2'), MODUL)).toBe('holds');
  answer = 'other';
  expect(await page.evaluate(async (m) => (await import(m)).checkRoleAndPick('kind2'), MODUL)).toBe('lost:freund');
  answer = 'down';
  expect(await page.evaluate(async (m) => (await import(m)).checkRoleAndPick('kind2'), MODUL)).toBe('unknown');
  await expect(page.getByText(/wieder freigegeben/)).toHaveCount(0);
});
