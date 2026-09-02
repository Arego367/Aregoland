/**
 * 1349g — Der Scan-Bereich muss dastehen, BEVOR die Kamera ihn sucht.
 *
 * **Dieser Lauf existiert wegen eines Fehlers, den der Umbau selbst gemacht
 * hat.** Beim Zusammenlegen der fünf Scan-Stellen wanderte das Kamera-Leben in
 * einen gemeinsamen Haken (`use-code-scanner.ts`). Der setzte das Feld
 * `scanning` zuerst ERST, wenn die Kamera stand — und genau das geht nicht:
 * drei der fünf Stellen rendern den Scan-Bereich nur, WENN dieses Feld wahr
 * ist. Die Kamera suchte also einen Bereich, den es noch gar nicht gab, und
 * `QrCameraScanner` wirft dann „Scan-Bereich … nicht gefunden".
 *
 * Das Tückische daran: **es baut, es lintet, und die Typprüfung ist still.**
 * Auch die vorhandenen Browser-Läufe blieben grün — sie fassen alle den
 * ZEIGEN-Zweig an, keiner den SCANNEN-Zweig. Ein Fehler, der nur in der
 * laufenden App sichtbar ist und den niemand misst, ist genau die Sorte, die
 * bis zum Nutzer durchkommt.
 *
 * Geprüft wird darum das Kleinste, was trägt: **nach einem Tipp auf „scannen"
 * steht der Bereich im Baum.** Ob danach wirklich ein Kamerabild kommt, hängt
 * am Gerät und ist hier bewusst NICHT der Maßstab — im Prüf-Browser gibt es
 * keine echte Kamera, und ein Lauf, der darauf besteht, misst die Umgebung
 * statt den Code.
 *
 * Lauf: npx playwright test tests/scanner-region-appears.spec.ts
 */

import { test, expect, type Page } from '@playwright/test';

/**
 * Geräte-Karte hochfahren — derselbe Aufbau wie `device-connect-both-ways`
 * (1349f), nur ohne dessen Sonderfälle. Ein echtes P-256-Paar, weil die
 * Boot-Kette einen selbstgebauten Eintrag für ungültig hält und still eine
 * frische Identität anlegt.
 */
async function mountDeviceCard(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { __seed: Promise<void> }).__seed = (async () => {
      const pair = await crypto.subtle.generateKey(
        { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
      );
      const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
      const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
      const mod = await import('/src/app/auth/crypto.ts');
      const deviceId = await mod.deriveDeviceIdFromJwk(publicKeyJwk);
      localStorage.setItem('aregoland_language', 'de');
      localStorage.setItem('aregoland_identity', JSON.stringify({
        deviceId, publicKeyJwk, privateKeyJwk, keyType: 'jwk',
        displayName: 'Prüf-Gerät', createdAt: '2026-01-01T00:00:00.000Z',
      }));
      localStorage.setItem('aregoland_eudi_hash', 'hash-1349g');
      localStorage.setItem('aregoland_fsk', JSON.stringify({
        level: 18, method: null, eudiHash: 'hash-1349g',
      }));
    })();
  });
  await page.route('**/identity/list', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ linked_identities: [] }),
  }));
  await page.goto('/');
  await page.evaluate(async () => { await (window as unknown as { __seed: Promise<void> }).__seed; });
  await page.reload();
  await page.evaluate(async () => {
    let m: typeof import('./device-list-cluster.mount');
    try { m = await import('/tests/device-list-cluster.mount.ts'); }
    catch { m = await import('/tests/device-list-cluster.mount'); }
    await m.mountDeviceList();
  });
}

test('Geräte-Karte: nach dem Tipp auf „scannen" steht der Scan-Bereich im Baum', async ({ page }) => {
  await mountDeviceCard(page);
  const host = page.locator('#device-list-host');

  // Vorprobe — sonst wäre der Lauf auch grün, wenn der Bereich SCHON dastünde
  // und der Klick gar nichts bewirkt hätte.
  await expect(host.locator('#device-add-scan-region')).toHaveCount(0);

  await host.getByRole('button', { name: 'Code des anderen Geräts scannen' }).click();

  // Der Bereich muss da sein, bevor die Kamera ihn sucht. Der gemeinsame Haken
  // wartet danach absichtlich einen kurzen Vorlauf ab (DOM_SETTLE_MS) — genau
  // damit dieser Knoten steht.
  await expect(host.locator('#device-add-scan-region')).toHaveCount(1);
});

test('Geräte-Karte: der Scan-Bereich verschwindet wieder, wenn man abbricht', async ({ page }) => {
  await mountDeviceCard(page);
  const host = page.locator('#device-list-host');
  await host.getByRole('button', { name: 'Code des anderen Geräts scannen' }).click();
  await expect(host.locator('#device-add-scan-region')).toHaveCount(1);

  // Abbrechen räumt die Kamera ab UND nimmt den Bereich zurück. Ohne die
  // Gegenrichtung wäre auch ein Haken grün, der `scanning` nie mehr zurücksetzt
  // — und dann bliebe die Kamera nach dem Abbruch am Leben.
  await host.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(host.locator('#device-add-scan-region')).toHaveCount(0);
});
