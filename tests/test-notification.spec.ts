import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Der Knopf „Test-Benachrichtigung senden" (Einstellungen → Benachrichtigungen).
 *
 * Er existiert für den Fall „bei mir kommt nichts an": Wer nachsehen will, ob
 * Meldungen sein Gerät erreichen, braucht sonst immer jemand Zweiten, der ihm
 * etwas schickt. Damit der Knopf etwas beweist, muss er den ECHTEN Weg gehen —
 * Weckruf über den Server und zurück aufs Gerät. Eine lokal gemalte Einblendung
 * wäre schlimmer als kein Test: sie gäbe falsche Sicherheit.
 *
 * Geprüft wird an der echt gerenderten Seite:
 *   - Der Knopf löst wirklich einen Weckruf über den Server aus (POST
 *     /push/wakeup) — an das EIGENE Gerät, als Test markiert und mit Vorlauf,
 *     damit der Nutzer das Handy sperren kann.
 *   - Gezogen wird nur eine EINGESCHALTETE Kategorie (sonst käme nichts an und
 *     der Nutzer hielte den Test für kaputt, obwohl alles funktioniert).
 *   - Sind alle Kategorien aus, wird gar nicht erst gesendet — die Seite sagt
 *     stattdessen, welcher Schalter fehlt.
 *   - Kommt die Meldung zurück, während die App offen ist, sagt die Seite es
 *     (dann zeigt das Handy bewusst keine System-Meldung).
 *   - EAA: der Aktions-Knopf hat einen Screenreader-Namen und ein Tap-Ziel
 *     ≥ 44 px, der Stand wird über `aria-live` vorgelesen.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

const HOST = '#notif-test-host';

// Die Browser-Erlaubnis bildet der Mount-Helfer nach: der kopflose Test-Browser
// antwortet immer 'denied' (auch mit erteilter Playwright-Erlaubnis), und die
// Seite zeigte dann ehrlich „Push ist aus" — jeder Test hier wäre blind.

interface WakeupBody {
  device_id: string;
  target_device_id: string;
  kind?: string;
  test?: boolean;
  delay_ms?: number;
}

/** Fängt den Weckruf ab, statt ihn an den echten Server zu schicken. */
async function captureWakeup(page: Page): Promise<WakeupBody[]> {
  const seen: WakeupBody[] = [];
  await page.route('**/push/wakeup', async (route) => {
    seen.push(JSON.parse(route.request().postData() ?? '{}') as WakeupBody);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, scheduled: true, delayMs: 10_000, tokens: 1 }),
    });
  });
  return seen;
}

async function mount(
  page: Page,
  enabled: string[],
  opts: { push?: boolean; browserPermission?: NotificationPermission } = {},
): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (o) => {
    const m = await import('/tests/test-notification.mount.ts');
    await m.mountNotificationsTab(o);
  }, { enabled, ...opts });
  await page.waitForSelector(`${HOST} button`, { state: 'visible' });
  // Die Karte aufklappen (Struktur A: zugeklappt startet jede Karte).
  await page.getByRole('button', { name: 'Test-Benachrichtigung' }).click();
}

test('Der Knopf schickt einen echten Weckruf an das eigene Gerät — mit Vorlauf', async ({ page }) => {
  const seen = await captureWakeup(page);
  // Nur „Termine" an: dann DARF der Test nur diesen Typ ziehen.
  await mount(page, ['calendar']);

  await page.getByRole('button', { name: 'Test-Benachrichtigung an dieses Gerät senden' }).click();
  await expect.poll(() => seen.length).toBe(1);

  const body = seen[0];
  expect(body.test).toBe(true);
  // An sich selbst — der Server nimmt Test und Vorlauf nur dafür an.
  expect(body.target_device_id).toBe(body.device_id);
  expect(body.device_id).toBeTruthy();
  // Vorlauf, damit der Nutzer die App zumachen / das Handy sperren kann. Beim
  // SERVER, nicht in der App: eine weggeschaltete App friert das Handy ein.
  expect(body.delay_ms).toBeGreaterThanOrEqual(5_000);
  // Und der gezogene Typ ist der eine eingeschaltete.
  expect(body.kind).toBe('calendar');

  // Die Seite sagt, was jetzt zu tun ist.
  await expect(page.locator(HOST)).toContainText('Test läuft — jetzt Handy sperren');
  await expect(page.locator(HOST)).toContainText('Neuer Termin');
});

test('Alles aus → gar nicht erst senden, sondern sagen woran es liegt', async ({ page }) => {
  const seen = await captureWakeup(page);
  await mount(page, []);

  await expect(page.locator(HOST)).toContainText('Alle Kategorien sind ausgeschaltet');
  const knopf = page.getByRole('button', { name: 'Test-Benachrichtigung an dieses Gerät senden' });
  await expect(knopf).toBeDisabled();
  expect(seen).toHaveLength(0);
});

test('Master-Schalter aus → Hinweis statt Test', async ({ page }) => {
  await captureWakeup(page);
  await mount(page, ['calendar'], { push: false });

  await expect(page.locator(HOST)).toContainText('Benachrichtigungen sind ausgeschaltet');
  await expect(
    page.getByRole('button', { name: 'Test-Benachrichtigung an dieses Gerät senden' }),
  ).toBeDisabled();
});

test('Kommt die Meldung bei offener App an, sagt die Seite es', async ({ page }) => {
  const seen = await captureWakeup(page);
  await mount(page, ['moments']);

  await page.getByRole('button', { name: 'Test-Benachrichtigung an dieses Gerät senden' }).click();
  await expect.poll(() => seen.length).toBe(1);
  expect(seen[0].kind).toBe('moment');

  // Rückweg nachstellen: genau das Ereignis, das die native Hülle feuert.
  await page.evaluate(async (kind) => {
    const m = await import('/tests/test-notification.mount.ts');
    m.simulateArrival(kind);
  }, 'moment');

  await expect(page.locator(HOST)).toContainText('Test ist angekommen');
  await expect(page.locator(HOST)).toContainText('Neuer Moment');
});

test('EAA: Screenreader-Name, Tap-Ziel und vorgelesener Stand', async ({ page }) => {
  await captureWakeup(page);
  await mount(page, ['calendar']);

  const knopf = page.getByRole('button', { name: 'Test-Benachrichtigung an dieses Gerät senden' });
  const box = await stableBoundingBox(knopf);
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);

  // Der Stand-Bereich wird vorgelesen, ohne dass der Nutzer ihn suchen muss.
  await expect(page.locator(`${HOST} [aria-live="polite"]`)).toHaveCount(1);
});
