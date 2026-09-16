import { test, expect, type Page } from '@playwright/test';

/**
 * Freigabe eines weiteren Kind-Geräts (1951b, `2 Mein Konto Modul.md` 2.7.10) —
 * die drei Oberflächen am echt gerenderten Baustein, der Server abgefangen.
 * Den Server selbst misst `signaling-server/child-device-hold.smoke.mjs`, den
 * Sender `tests/device-hold-sender.smoke.mjs`.
 */

async function load(page: Page, fn: string, arg: unknown): Promise<unknown> {
  await page.goto('/');
  return page.evaluate(async ([f, a]) => {
    const m = await import('/tests/device-hold-ui.mount.ts');
    return (m as Record<string, (x: unknown) => Promise<unknown>>)[f as string](a);
  }, [fn, arg] as const);
}
const host = (page: Page) => page.locator('#hold-host');

test('Verwalter: Eintrag mit Gerät, Kind und Ja/Nein; das Ja geht unterschrieben hin', async ({ page }) => {
  const answers: Record<string, unknown>[] = [];
  let listed = false;
  await page.route('**/child-settings/device-holds', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    if (body.action === 'list') {
      const holds = listed ? [] : [
        { device_id: 'AC-1111', child_id: 'KID', device_name: 'Windows-PC', requested_at: '2026-09-16T10:00:00.000Z', state: 'pending' },
        { device_id: 'AC-2222', child_id: 'KID', device_name: null, requested_at: '2026-09-15T10:00:00.000Z', state: 'unconfirmed' },
      ];
      return route.fulfill({ json: { holds } });
    }
    answers.push(body);
    listed = true;
    return route.fulfill({ json: { ok: true, state: 'approved' } });
  });
  await load(page, 'mountGuardian', { KID: 'Mia' });
  await expect(host(page)).toContainText('Neue Geräte');
  await expect(host(page)).toContainText('Windows-PC');
  await expect(host(page)).toContainText('Mia möchte dieses Gerät dazunehmen. Stimmt das?');
  await expect(host(page)).toContainText('Neues Gerät');
  await expect(host(page)).toContainText('Ist schon mit dem Konto von Mia verbunden, aber nie freigegeben.');
  await expect(host(page).getByRole('button', { name: 'Ja, stimmt' })).toHaveCount(2);
  await expect(host(page).getByRole('button', { name: 'Nein' })).toHaveCount(2);
  await host(page).getByRole('button', { name: 'Ja, stimmt' }).first().click();
  await expect(host(page)).not.toContainText('Windows-PC');
  expect(answers.length).toBe(1);
  expect(answers[0]).toMatchObject({ action: 'answer', child_id: 'KID', device_id: 'AC-1111', approve: true });
  expect(typeof answers[0].signature).toBe('string');
});

test('Verwalter: kommt die Antwort nicht an, bleibt die Frage mit Grund stehen', async ({ page }) => {
  await page.route('**/child-settings/device-holds', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    if (body.action === 'list') {
      return route.fulfill({ json: { holds: [{ device_id: 'AC-1111', child_id: 'KID', device_name: 'Windows-PC', requested_at: '2026-09-16T10:00:00.000Z', state: 'pending' }] } });
    }
    return route.fulfill({ status: 500, json: {} });
  });
  await load(page, 'mountGuardian', { KID: 'Mia' });
  await host(page).getByRole('button', { name: 'Nein' }).click();
  await expect(host(page)).toContainText('Windows-PC');
  await expect(host(page).getByRole('alert')).toContainText('Deine Antwort kam nicht an.');
});

test('Verwalter ohne wartende Geräte: nichts steht da', async ({ page }) => {
  await page.route('**/child-settings/device-holds', (route) => route.fulfill({ json: { holds: [] } }));
  await load(page, 'mountGuardian', {});
  await expect(host(page)).not.toContainText('Neue Geräte');
});

test('Wartendes Gerät: nennt den Verwalter beim Namen; nach Nein sind die Namen weg', async ({ page }) => {
  let answer = 'pending';
  await page.route('**/identity/device-hold', (route) => route.fulfill({ json: { status: answer } }));
  await load(page, 'mountWaiting', ['Papa Tom']);
  await expect(host(page)).toContainText('Dieses Gerät wartet auf das Ja deines Verwalters Papa Tom.');
  // Gegenprobe: derselbe Baustein nach einem Nein.
  answer = 'none';
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(host(page)).toContainText('Dieses Gerät wurde nicht freigegeben.');
  await expect(host(page)).not.toContainText('Papa Tom');
  expect(await page.evaluate(() => localStorage.getItem('aregoland_device_hold_waiting'))).toBeNull();
});

test('Kind-Gerät: wartet → Zurückziehen; freigegeben → Jetzt verbinden', async ({ page }) => {
  let answer = 'pending';
  await page.route('**/identity/device-hold', (route) => route.fulfill({ json: { status: answer } }));
  await load(page, 'mountSent', null);
  await expect(host(page)).toContainText('Ein neues Gerät wartet auf das Ja deines Verwalters Papa Tom.');
  await expect(host(page).getByRole('button', { name: 'Zurückziehen' })).toHaveCount(1);
  await expect(host(page).getByRole('button', { name: 'Jetzt verbinden' })).toHaveCount(0);
  answer = 'approved';
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(host(page)).toContainText('Papa Tom hat das neue Gerät freigegeben.');
  await host(page).getByRole('button', { name: 'Jetzt verbinden' }).click();
  expect(await page.evaluate(() => (window as unknown as { __connected: number }).__connected)).toBe(1);
});

test('Wartendes Gerät: das Nein kommt als Weckruf des Servers an', async ({ page }) => {
  let answer = 'pending';
  await page.route('**/identity/device-hold', (route) => route.fulfill({ json: { status: answer } }));
  await page.route('**/whoami/**', (route) => route.fulfill({ json: {} }));
  await load(page, 'mountWaiting', ['Papa Tom']);
  await expect(host(page)).toContainText('Papa Tom');
  answer = 'none';
  // Derselbe Weg wie der Inbox-Zweig `device_hold_changed`.
  await page.evaluate(async () => {
    const m = await import('/src/app/lib/device-hold.ts');
    m.onDeviceHoldChanged();
  });
  await expect(host(page)).toContainText('Dieses Gerät wurde nicht freigegeben.');
  await expect(host(page)).not.toContainText('Papa Tom');
});
