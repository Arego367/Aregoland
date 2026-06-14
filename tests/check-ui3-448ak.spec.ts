import { test } from '@playwright/test';

test('448ak-UI3: Benachrichtigungen-Screen navigieren', async ({ page }) => {
  await page.goto('/');
  await page.waitForTimeout(400);
  await page.evaluate(async () => {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const pub = await crypto.subtle.exportKey('jwk', kp.publicKey);
    const priv = await crypto.subtle.exportKey('jwk', kp.privateKey);
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'AC-UI3-AK', displayName: 'UI Test', publicKeyJwk: pub, privateKeyJwk: priv, createdAt: new Date().toISOString() }));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 12, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' }));
    localStorage.removeItem('aregoland_notifications');
  });
  await page.reload();
  await page.waitForTimeout(2000);

  // Über Avatar-Menü → Einstellungen
  await page.locator('.rounded-full').first().click({ timeout: 3000 });
  await page.waitForTimeout(400);
  await page.locator('text=Einstellungen').first().click({ timeout: 3000 });
  await page.waitForTimeout(800);
  
  // Scroll nach unten um Benachrichtigungen zu finden
  await page.evaluate(() => window.scrollTo(0, 500));
  await page.waitForTimeout(400);
  await page.screenshot({ path: '/tmp/448ak-settings-scrolled.png' });
  
  // Finde Benachrichtigungen und klicke
  const notif = page.locator('text=Benachrichtigungen').first();
  const vis = await notif.isVisible({ timeout: 2000 }).catch(() => false);
  console.log('Benachrichtigungen sichtbar nach scrollen:', vis);
  if (vis) {
    await notif.click();
    await page.waitForTimeout(800);
    await page.screenshot({ path: '/tmp/448ak-notif-final.png' });
    // Prüfe alle 4 Schalter
    const push = await page.locator('[aria-label*="Push"]').isVisible({ timeout: 1000 }).catch(() => false);
    const calls = await page.locator('[aria-label*="Anrufe"]').isVisible({ timeout: 1000 }).catch(() => false);
    const msgs = await page.locator('[aria-label*="Nachrichten"]').isVisible({ timeout: 1000 }).catch(() => false);
    const sounds = await page.locator('[aria-label*="Töne"]').isVisible({ timeout: 1000 }).catch(() => false);
    console.log('Push:', push, 'Anrufe:', calls, 'Nachrichten:', msgs, 'Töne:', sounds);
  }
});
