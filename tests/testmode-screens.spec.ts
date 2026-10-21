import { test, expect } from '@playwright/test';

/**
 * The test mode's screens as a person sees them (3461ac, designer sheet
 * Testumgebung-3461): a taken role says by whom and cannot be taken; the test
 * run shows the role, what runs, and per category how it went — in words.
 */

const MODUL = '/tests/testmode-screens.mount.ts';

test.use({ viewport: { width: 390, height: 844 } });

test('Schalter: Karte, Nachfrage sagt was mitgeht und was bleibt, Abbrechen schließt', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async (m) => { await (await import(m)).mountSwitchCard(); }, MODUL);
  await expect(page.getByText('Testumgebung', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Testumgebung starten' }).click();
  const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  await expect(dialog.getByText('Testumgebung starten?')).toBeVisible();
  await expect(dialog.getByText(/Kontakte, Chats und alles von anderen Menschen nicht/)).toBeVisible();
  await expect(dialog.getByText(/öffnet sich in einem neuen Fenster/)).toBeVisible();
  await expect(dialog.getByText(/Dieses Fenster bleibt die echte App, dein Konto und alles darin bleiben unberührt/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Fenster öffnen' })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('nachfrage.png') });
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(page.getByText('Testumgebung starten?')).toBeHidden();
  expect(page.url()).not.toContain('dev.aregoland');
});

test('Schalter: ein blockiertes Fenster sagt es, die Nachfrage bleibt offen (3461cc)', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => { window.open = () => null; });
  await page.evaluate(async (m) => { await (await import(m)).mountSwitchCard(); }, MODUL);
  await page.getByRole('button', { name: 'Testumgebung starten' }).click();
  const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  await dialog.getByRole('button', { name: 'Fenster öffnen' }).click();
  await expect(dialog.getByText('Das neue Fenster wurde blockiert. Erlaube Pop-ups für Aregoland und versuch es noch einmal.')).toBeVisible();
  await expect(dialog.getByText('Testumgebung starten?')).toBeVisible();
  expect(page.url()).not.toContain('dev.aregoland');
});

test('Schalter: ein Kinderkonto sieht ihn nicht (3461bw)', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async (m) => { await (await import(m)).mountSwitchCard(true); }, MODUL);
  await page.waitForTimeout(500);
  await expect(page.getByRole('button', { name: 'Testumgebung starten' })).toHaveCount(0);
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
  await expect(page.getByText('Zurück zur echten App')).toBeVisible();
  // Opened by the test run itself (no opener): the window goes to the real app in itself (3461cf).
  await expect(page.getByText('Wechselt in diesem Fenster zur echten App.')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('rolle.png') });
});

test('Rückweg: ein von der App geöffnetes Fenster schließt sich (3461cc/cf)', async ({ page }) => {
  await page.route('**/testgeraete/rollen', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ roles: [] }) }));
  await page.goto('/');
  await page.evaluate(() => { Object.defineProperty(window, 'opener', { value: {}, configurable: true }); });
  await page.evaluate(async (m) => { await (await import(m)).mountRolePick(); }, MODUL);
  await expect(page.getByText('Schließt dieses Fenster.')).toBeVisible();
  await page.getByRole('button', { name: 'Zurück' }).click();
  await expect(page.getByRole('button', { name: 'Fenster schließen' })).toBeVisible();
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
