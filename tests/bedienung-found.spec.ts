import { test, expect, type Page } from '@playwright/test';

/**
 * „Hast du gefunden, was du suchst?" (3295o, Entwurf Hilfe-Fenster-3295; Karte
 * 2.3/2.3.2). Unter den Treffern der Hilfe-Karte und am Ende jedes Kapitels:
 * nichts geht ohne Tippen; mit Tippen genau das Kapitel, das Suchwort (wenn das
 * Kapitel aus einer Suche kam) und Ja/Nein — kein Name, keine Kennung im Körper.
 * Der Server ist durch `page.route` ersetzt; was er zählt, prüft
 * signaling-server/support-message.smoke.mjs.
 *
 * Drives the real `FoundFeedback.tsx` in the Help card and at a chapter's end;
 * the sender's guards (`bedienung-found.ts`) are bedienung-found.smoke.mjs (3372e).
 */

test.use({ viewport: { width: 390, height: 800 } });

async function openHelp(page: Page): Promise<Array<Record<string, unknown>>> {
  const bodies: Array<Record<string, unknown>> = [];
  await page.route('**/support/answers', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"answers":[]}' }));
  await page.route('**/support/found', async (route) => {
    bodies.push(JSON.parse(route.request().postData() ?? '{}'));
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
  });
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-diary"]', { timeout: 60_000 });
  await page.evaluate(() => {
    localStorage.setItem('aregoland_fsk', JSON.stringify({
      level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi', eudiHash: 'found-test',
    }));
  });
  await page.reload();
  await page.waitForSelector('[data-testid="dashboard-tile-diary"]', { timeout: 30_000 });
  // 3359: a session token counts only once this run has it (the app's own
  // `auth_ok` would bring it; here there is no server line).
  await page.evaluate(async (t) => (await import('/src/app/auth/session-token.ts')).setSessionToken(t), 'found-test');
  await page.click('[data-app-menu="header"]');
  await page.getByText('Hilfe', { exact: true }).last().click();
  await expect(page.getByText('Wie können wir helfen?')).toBeVisible();
  return bodies;
}

test('unter den Treffern: Ja schickt das Suchwort ohne Kapitel, und erst auf Tippen', async ({ page }) => {
  test.setTimeout(120_000);
  const bodies = await openHelp(page);
  await page.getByRole('searchbox').first().fill('Kalender');
  await expect(page.getByText('Hast du gefunden, was du suchst?')).toBeVisible();
  await expect(page.getByText('Geht an uns: dein Suchwort und Ja oder Nein — ohne deinen Namen.')).toBeVisible();
  await page.waitForTimeout(500);
  expect(bodies).toHaveLength(0);
  await page.getByRole('button', { name: 'Ja', exact: true }).click();
  await expect(page.getByText('Danke! Das hilft uns, die Bedienung besser zu machen.')).toBeVisible();
  expect(bodies).toEqual([{ chapter: null, query: 'Kalender', found: true }]);
});

test('am Ende des Kapitels aus einer Suche: Kapitel und Suchwort; Nein führt zum neuen Anliegen', async ({ page }) => {
  test.setTimeout(120_000);
  const bodies = await openHelp(page);
  await page.getByRole('searchbox').first().fill('Kalender');
  await page.getByRole('button', { name: 'Alltag' }).first().click();
  await expect(page.getByText('Geht an uns: dein Suchwort, das Kapitel und Ja oder Nein — ohne deinen Namen.')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Nein', exact: true }).last().click();
  await expect(page.getByText('Danke, wir sehen uns das an. Magst du uns schreiben, was du suchst?')).toBeVisible();
  expect(bodies).toEqual([{ chapter: '5 Alltag Bedienung.md', query: 'Kalender', found: false }]);
  await page.getByRole('button', { name: 'Neues Anliegen' }).click();
  await expect(page.getByLabel('Dein Anliegen')).toHaveValue('');
});

test('ein Kapitel aus der Liste ohne Suche: nur das Kapitel', async ({ page }) => {
  test.setTimeout(120_000);
  const bodies = await openHelp(page);
  await page.getByRole('button', { name: /Bedienung/ }).first().click();
  await page.getByRole('button', { name: 'Mein Konto' }).click();
  await expect(page.getByText('Geht an uns: das Kapitel und Ja oder Nein — ohne deinen Namen.')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Ja', exact: true }).last().click();
  await expect(page.getByText('Danke! Das hilft uns, die Bedienung besser zu machen.')).toBeVisible();
  expect(bodies).toEqual([{ chapter: '2 Mein Konto Bedienung.md', query: null, found: true }]);
});
