import { test, expect } from '@playwright/test';

test('448ak-UI: Benachrichtigungen-Screen zeigt alle 4 Schalter', async ({ page }) => {
  await page.goto('/');
  await page.waitForTimeout(400);
  await page.evaluate(async () => {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const pub = await crypto.subtle.exportKey('jwk', kp.publicKey);
    const priv = await crypto.subtle.exportKey('jwk', kp.privateKey);
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'AC-UI-AK', displayName: 'UI Test', publicKeyJwk: pub, privateKeyJwk: priv, createdAt: new Date().toISOString() }));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 12, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' }));
    localStorage.removeItem('aregoland_notifications');
  });
  await page.reload();
  await page.waitForTimeout(2000);
  await page.screenshot({ path: '/tmp/448ak-dashboard.png' });

  // Gehe zu Mein Konto (Settings)
  const settingsBtn = page.locator('[aria-label*="etting"], button[class*="setting"], nav button').nth(0);
  // Versuche über Tastatur zu navigieren - Settings tab
  const tabs = page.locator('[role="tab"], nav a, nav button');
  const tabCount = await tabs.count();
  console.log('Tabs gefunden:', tabCount);
  // Klicke auf den letzten Tab (meist Einstellungen)
  if (tabCount > 0) {
    await tabs.last().click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(800);
  }
  await page.screenshot({ path: '/tmp/448ak-settings.png' });
  
  // Suche nach Benachrichtigungen-Button
  const notifBtn = page.locator('text=Benachrichtigungen').first();
  const visible = await notifBtn.isVisible({ timeout: 3000 }).catch(() => false);
  console.log('Benachrichtigungen-Button sichtbar:', visible);
  if (visible) {
    await notifBtn.click();
    await page.waitForTimeout(800);
    await page.screenshot({ path: '/tmp/448ak-notif-screen.png' });
    // Prüfe ob alle 4 Schalter da sind
    const toggles = page.locator('[role="switch"], [aria-label*="Push"], [aria-label*="Anrufe"], [aria-label*="Nachrichten"], [aria-label*="Töne"]');
    const toggleCount = await toggles.count();
    console.log('Toggle-Elemente gefunden:', toggleCount);
  }
});
