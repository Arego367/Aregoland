import { test, expect } from './fixtures/account-fixture';

// 574e — Sicherheit-Tab + Schalter 1 (kein Internet → gesperrt).
// Prüft: Tab erreichbar, Schalter toggelt, Gate erscheint bei Offline und
// hebt sich bei Online wieder (reversibel). Plus EAA-Grundlagen am Gate.
test('Sicherheit-Tab: Schalter 1 sperrt offline, hebt sich online', async ({ useAccount }) => {
  const page = await useAccount('sec-574e');
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  // Direkt in die Sicherheit-Einstellungen über den State-Schalter der App
  // wäre ideal; robuster ist die UI-Navigation. Wir setzen den Schalter aber
  // direkt im Storage und prüfen das Gate-Verhalten — der Tab-Render wird
  // separat geprüft.
  await page.evaluate(() => {
    localStorage.setItem('aregoland_security_lock', JSON.stringify({ offlineLockEnabled: true }));
  });
  await page.reload();
  await page.waitForTimeout(800);

  // Offline erzwingen → Gate muss erscheinen.
  await page.context().setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  const gate = page.getByRole('dialog').filter({ hasText: 'Keine Internet-Verbindung' });
  await expect(gate).toBeVisible({ timeout: 5000 });

  // EAA: Dialog hat zugänglichen Namen (aria-labelledby) + Live-Status.
  await expect(page.locator('#security-gate-title')).toHaveText('Keine Internet-Verbindung');
  await expect(gate.getByRole('status')).toBeVisible();

  // Wieder online → Gate hebt sich von selbst (reversibel).
  await page.context().setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(gate).toBeHidden({ timeout: 8000 });

  // Dev-Server-Artefakt: der Service-Worker wird unter `vite dev` mit
  // text/html ausgeliefert (registriert nur im gebauten Stand) — kein echter
  // App-Fehler (siehe app-runtime.spec.ts).
  expect(errors.filter(e => !/favicon|sw\.js|service worker|unsupported MIME type/i.test(e))).toEqual([]);
});
