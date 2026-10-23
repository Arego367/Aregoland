import { test, expect, type Page } from '@playwright/test';

/**
 * Das Hilfe-Fenster mit seinen Anliegen (3295m, Entwurf Hilfe-Fenster-3295,
 * Variante C; Karte 2.3/2.3.9).
 *
 * Aras (3295d): er sah nur sein altes Anliegen und konnte kein neues beginnen,
 * und die Liste der alten war weg. Geprüft im echten Aufbau: das Menü zeigt
 * „Meine Anliegen" mit den letzten zwei und „Alle Anliegen (n)", die Liste
 * trennt Offen und Erledigt, ein Faden wird gelesen, „Ja, erledigt" schließt
 * ihn, „Aus der Liste entfernen" fragt zweimal, und eine neue Antwort vom
 * Server landet als ungelesen am richtigen Anliegen. Der Server ist durch
 * `page.route` ersetzt.
 *
 * Drives the real `SupportRequestsTab.tsx` (Offen/Erledigt), its rows
 * `SupportRequestRow.tsx` (dot, title, status line) and the list hook
 * `use-support-tickets.ts` (a late answer lands unread) — 3372e.
 *
 * 3303o (Aras 3303n: „Ich will … ein Ticket selber schließen können"): a
 * waiting request has „Anliegen schließen" — one confirm, `POST /support/done`
 * with ticket and issue, then „Erledigt", readable, in the closed list; a
 * refusal keeps it open and says why. „Ja, erledigt" closes the issue too.
 */

test.use({ viewport: { width: 390, height: 800 } });

const T = (n: string) => n.repeat(32);
const now = Date.now();
const TICKETS = [
  { ticket: T('1'), text: 'Wie ändere ich die Schriftgröße?', sentAt: now - 3 * 86_400_000, doneAt: now - 3 * 86_400_000 + 60_000,
    answer: { text: 'Unter Mein Konto → Erscheinungsbild.', video: null, answeredAt: now - 3 * 86_400_000 + 30_000 } },
  { ticket: T('2'), text: 'Geburtstage stehen doppelt\nSeit gestern sehe ich jeden zweimal.', sentAt: now - 86_400_000,
    answer: { text: 'Ein Mensch ist zweimal verknüpft.', video: null, answeredAt: now - 80_000_000 }, unread: true },
  { ticket: T('3'), text: 'Diagnose lässt sich nicht senden', sentAt: now - 60_000, diag: true },
];

async function openHelp(page: Page, tickets: unknown[]): Promise<void> {
  await page.route('**/support/answers', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"answers":[]}' }));
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-diary"]', { timeout: 60_000 });
  await page.evaluate((list) => {
    localStorage.setItem('aregoland_fsk', JSON.stringify({
      level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi', eudiHash: 'support-requests-test',
    }));
    localStorage.setItem('aregoland_support_tickets', JSON.stringify(list));
  }, tickets);
  await page.reload();
  await page.waitForSelector('[data-testid="dashboard-tile-diary"]', { timeout: 30_000 });
  // 3359: a session token counts only once this run has it (the app's own
  // `auth_ok` would bring it; here there is no server line).
  await page.evaluate(async (t) => (await import('/src/app/auth/session-token.ts')).setSessionToken(t), 'support-requests-test');
  await page.click('[data-app-menu="header"]');
  await page.getByText('Hilfe', { exact: true }).last().click();
  await expect(page.getByText('Wie können wir helfen?')).toBeVisible();
}

test('das Menü zeigt die letzten zwei Anliegen, die Liste trennt Offen und Erledigt', async ({ page }) => {
  test.setTimeout(120_000);
  await openHelp(page, TICKETS);
  await expect(page.getByRole('heading', { name: 'Meine Anliegen' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Diagnose lässt sich nicht senden/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Geburtstage stehen doppelt/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Schriftgröße/ })).toHaveCount(0);
  await page.getByRole('button', { name: /Alle Anliegen \(3\)/ }).click();

  await expect(page.getByRole('heading', { name: 'Offen' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Erledigt' })).toBeVisible();
  await expect(page.getByText(/Wartet auf Antwort · seit heute/)).toBeVisible();
  await expect(page.getByRole('img', { name: 'Neue Antwort' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: /Schriftgröße/ })).toBeVisible();
});

test('ein Faden wird gelesen, „Ja, erledigt" schließt ihn', async ({ page }) => {
  test.setTimeout(120_000);
  await openHelp(page, TICKETS);
  await page.getByRole('button', { name: /Geburtstage stehen doppelt/ }).click();
  await expect(page.getByText('Ein Mensch ist zweimal verknüpft.')).toBeVisible();
  await expect(page.getByText('Beantwortet', { exact: true })).toBeVisible();
  await expect(page.getByText('Hat dir das geholfen?')).toBeVisible();
  await page.getByRole('button', { name: 'Ja, erledigt' }).click();
  await expect(page.getByText(/Dieses Anliegen kannst du nur noch lesen\./)).toBeVisible();
  await expect(page.getByText('Hat dir das geholfen?')).toHaveCount(0);

  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_support_tickets') ?? '[]'));
  const t2 = stored.find((x: { ticket: string }) => x.ticket === '2'.repeat(32));
  expect(t2.unread).toBeFalsy();
  expect(typeof t2.doneAt).toBe('number');
});

test('„Aus der Liste entfernen" fragt zweimal, und eine späte Antwort bleibt draußen', async ({ page }) => {
  test.setTimeout(120_000);
  await openHelp(page, TICKETS);
  await page.getByRole('button', { name: /Diagnose lässt sich nicht senden/ }).click();
  await expect(page.getByText('Wartet auf Antwort', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Aus der Liste entfernen' }).click();
  await expect(page.getByText('Anliegen entfernen?')).toBeVisible();
  await page.getByRole('button', { name: 'Entfernen', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Bist du sicher?' })).toBeVisible();
  await page.getByRole('button', { name: /Ja, entfernen/ }).click();
  await expect(page.getByText('Wie können wir helfen?')).toBeVisible();
  await expect(page.getByRole('button', { name: /Diagnose lässt sich nicht senden/ })).toHaveCount(0);

  // Die Antwort auf das entfernte Anliegen kommt doch noch — sie taucht nicht wieder auf.
  await page.unroute('**/support/answers');
  await page.route('**/support/answers', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ answers: [{ ticket: '3'.repeat(32), text: 'Späte Antwort', answered_at: Date.now() }] }),
  }));
  await page.route('**/support/answers/ack', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }));
  await page.getByRole('button', { name: /Alle Anliegen|Geburtstage/ }).first().click();
  await page.waitForTimeout(500);
  await expect(page.getByText('Späte Antwort')).toHaveCount(0);
  await expect(page.getByText('Auf einem anderen Gerät gefragt')).toHaveCount(0);
});

test('ein neues Gerät: kein „Meine Anliegen", die Liste sagt warum', async ({ page }) => {
  test.setTimeout(120_000);
  await openHelp(page, []);
  await expect(page.getByRole('heading', { name: 'Meine Anliegen' })).toHaveCount(0);
  await expect(page.getByText('Selbst nachsehen')).toBeVisible();
  await expect(page.getByText('Für den Support')).toBeVisible();
  await expect(page.getByText('Rechtliches')).toBeVisible();
  await expect(page.getByRole('button', { name: /Notfall/ })).toBeVisible();
});

test('„Nein, nachfragen" schreibt ins selbe Anliegen, es wartet wieder (3295n)', async ({ page }) => {
  test.setTimeout(120_000);
  const mitIssue = TICKETS.map((x) => (x.ticket === T('2') ? { ...x, issue: 42 } : x));
  await openHelp(page, mitIssue);
  const bodies: Array<{ ticket?: string; issue?: number; text?: string }> = [];
  const ids: string[] = [];
  await page.route('**/support/followup', async (route) => {
    bodies.push(JSON.parse(route.request().postData() ?? '{}'));
    ids.push(route.request().headers()['x-support-request'] ?? '');
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
  });
  await page.getByRole('button', { name: /Geburtstage stehen doppelt/ }).click();
  await page.getByRole('button', { name: 'Nein, nachfragen' }).click();
  await page.getByLabel('Nachfrage').fill('Ich habe nur einen Kontakt, trotzdem doppelt.');
  await page.getByRole('button', { name: 'Senden' }).click();

  await expect(page.getByText('Ich habe nur einen Kontakt, trotzdem doppelt.')).toBeVisible();
  await expect(page.getByText(/^Nachgefragt · heute/)).toBeVisible();
  await expect(page.getByText('Wartet auf Antwort', { exact: true })).toBeVisible();
  await expect(page.getByText('Hat dir das geholfen?')).toHaveCount(0);
  expect(bodies[0]).toEqual({ ticket: T('2'), issue: 42, text: 'Ich habe nur einen Kontakt, trotzdem doppelt.' });
  expect(ids[0]).toMatch(/^[0-9a-f]{32}$/);

  // Die Antwort darauf kommt — sie steht unter der Nachfrage, das Anliegen ist wieder beantwortet.
  await page.unroute('**/support/answers');
  // The server lists the same answer with the same time until it is confirmed.
  const answeredAt = Date.now();
  await page.route('**/support/answers', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ answers: [{ ticket: T('2'), text: 'Dann liegt es am Kalender-Abo.', answered_at: answeredAt }] }),
  }));
  await page.route('**/support/answers/ack', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }));
  await page.getByRole('button', { name: 'Zurück' }).first().click();
  await page.getByRole('button', { name: /Geburtstage stehen doppelt/ }).click();
  await expect(page.getByText('Dann liegt es am Kalender-Abo.')).toBeVisible();
  await expect(page.getByText('Ein Mensch ist zweimal verknüpft.')).toBeVisible();
  await expect(page.getByText('Beantwortet', { exact: true })).toBeVisible();
});

test('ein Anliegen ohne Issue (vor 3295n) fragt mit einem neuen Anliegen nach', async ({ page }) => {
  test.setTimeout(120_000);
  await openHelp(page, TICKETS);
  await page.getByRole('button', { name: /Geburtstage stehen doppelt/ }).click();
  await page.getByRole('button', { name: 'Nein, nachfragen' }).click();
  await expect(page.getByLabel('Dein Anliegen')).toHaveValue('');
});

test('„Anliegen schließen" schließt ein wartendes Anliegen auch auf dem Server (3303o)', async ({ page }) => {
  test.setTimeout(120_000);
  const mitIssue = TICKETS.map((x) => (x.ticket === T('3') ? { ...x, issue: 77 } : x));
  await openHelp(page, mitIssue);
  const bodies: unknown[] = [];
  let status = 502;
  await page.route('**/support/done', async (route) => {
    bodies.push(JSON.parse(route.request().postData() ?? '{}'));
    await route.fulfill({ status, contentType: 'application/json', body: status === 200 ? '{"ok":true}' : '{"error":"support_unreachable"}' });
  });
  await page.getByRole('button', { name: /Diagnose lässt sich nicht senden/ }).click();
  await expect(page.getByText('Wartet auf Antwort', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Anliegen schließen' }).click();
  await expect(page.getByRole('heading', { name: 'Anliegen schließen?' })).toBeVisible();
  await expect(page.getByText(/Wir beantworten es dann nicht mehr\./)).toBeVisible();

  // Der Server sagt nein: das Anliegen bleibt offen, der Grund steht im Fenster.
  await page.getByRole('button', { name: 'Schließen', exact: true }).click();
  await expect(page.getByText(/Der Support ist gerade nicht erreichbar/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Anliegen schließen?' })).toBeVisible();
  let stored = await page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_support_tickets') ?? '[]'));
  expect(stored.find((x: { ticket: string }) => x.ticket === '3'.repeat(32)).doneAt).toBeUndefined();

  status = 200;
  await page.getByRole('button', { name: 'Schließen', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Anliegen schließen?' })).toHaveCount(0);
  await expect(page.getByText(/Dieses Anliegen kannst du nur noch lesen\./)).toBeVisible();
  await expect(page.getByRole('paragraph').filter({ hasText: 'Diagnose lässt sich nicht senden' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Anliegen schließen' })).toHaveCount(0);
  expect(bodies.at(-1)).toEqual({ ticket: T('3'), issue: 77 });
  stored = await page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_support_tickets') ?? '[]'));
  expect(typeof stored.find((x: { ticket: string }) => x.ticket === '3'.repeat(32)).doneAt).toBe('number');

  // In der Liste steht es jetzt unter „Erledigt".
  await page.getByRole('button', { name: 'Zurück' }).first().click();
  await page.getByRole('button', { name: /Alle Anliegen \(3\)/ }).click();
  await expect(page.getByText(/Wartet auf Antwort · seit/)).toHaveCount(0);
});

test('„Ja, erledigt" schließt auch das Issue (3303o)', async ({ page }) => {
  test.setTimeout(120_000);
  const mitIssue = TICKETS.map((x) => (x.ticket === T('2') ? { ...x, issue: 42 } : x));
  await openHelp(page, mitIssue);
  const bodies: unknown[] = [];
  await page.route('**/support/done', async (route) => {
    bodies.push(JSON.parse(route.request().postData() ?? '{}'));
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
  });
  await page.getByRole('button', { name: /Geburtstage stehen doppelt/ }).click();
  await expect(page.getByRole('button', { name: 'Anliegen schließen' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Ja, erledigt' }).click();
  await expect(page.getByText(/Dieses Anliegen kannst du nur noch lesen\./)).toBeVisible();
  expect(bodies).toEqual([{ ticket: T('2'), issue: 42 }]);
});
