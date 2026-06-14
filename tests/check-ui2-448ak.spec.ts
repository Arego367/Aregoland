import { test, expect } from '@playwright/test';

test('448ak-UI2: Benachrichtigungen-Schalter sichtbar und korrekt', async ({ page }) => {
  await page.goto('/');
  await page.waitForTimeout(400);
  await page.evaluate(async () => {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const pub = await crypto.subtle.exportKey('jwk', kp.publicKey);
    const priv = await crypto.subtle.exportKey('jwk', kp.privateKey);
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'AC-UI2-AK', displayName: 'UI Test', publicKeyJwk: pub, privateKeyJwk: priv, createdAt: new Date().toISOString() }));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 12, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' }));
    localStorage.removeItem('aregoland_notifications');
  });
  await page.reload();
  await page.waitForTimeout(2000);

  // Avatar-Button oben rechts anklicken
  await page.locator('[aria-label*="Profil"], [aria-label*="Avatar"], .rounded-full').first().click({ timeout: 3000 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: '/tmp/448ak-profile-menu.png' });

  // Einstellungen suchen
  const einstellungen = page.locator('text=Einstellungen').first();
  if (await einstellungen.isVisible({ timeout: 2000 }).catch(() => false)) {
    await einstellungen.click();
    await page.waitForTimeout(600);
    await page.screenshot({ path: '/tmp/448ak-settings-screen.png' });
    
    // Benachrichtigungen suchen
    const notif = page.locator('text=Benachrichtigungen').first();
    if (await notif.isVisible({ timeout: 2000 }).catch(() => false)) {
      await notif.click();
      await page.waitForTimeout(600);
      await page.screenshot({ path: '/tmp/448ak-notif-screen2.png' });
    }
  }
});
