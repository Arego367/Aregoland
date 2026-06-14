/**
 * 448bx — Tippen auf die native Nachrichten-Benachrichtigung führt in den Chat.
 *
 * Behebt den Tester-/Aras-Befund (448bx/BD): Die Hülle feuerte beim Antippen der
 * Nachrichten-Benachrichtigung 'aregolandnative:notification-clicked', aber im Web
 * hörte niemand darauf — der Tipp lief ins Leere. Geprüft wird der neue Handler in
 * use-p2p-handlers.ts (Verhalten, keine Quelltext-/Selektor-Asserts):
 *   1. Payload mit chatId  → öffnet exakt diesen Chat (Composer + Chat-Kopf).
 *   2. Payload ohne chatId → führt in die Menschen-Liste (Sammel-Meldung).
 *   3. Fremder Typ (z.B. Erinnerung) → wird ignoriert, kein Chat öffnet.
 *
 * Stabile Marker statt Knopf-Text: der Chat zeigt das Composer-Eingabefeld
 * (placeholder "Nachricht...") + den Chat-Kopf als Überschrift; die Menschen-Liste
 * ihre eigene Überschrift. Eine UI-Umbenennung der Kacheln färbt den Test nicht rot.
 */
import { test, expect, type Page } from '@playwright/test';

const MY_ID = 'AC-TEST-448BX-ME';
const PEER_ID = 'AC-TEST-448BX-PEER';
const PEER_NAME = 'Mia BX';

async function setup(page: Page) {
  await page.goto('/');
  await page.waitForTimeout(500);
  await page.evaluate(async ({ myId, peerId, peerName }) => {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const pub = await crypto.subtle.exportKey('jwk', kp.publicKey);
    const priv = await crypto.subtle.exportKey('jwk', kp.privateKey);
    localStorage.setItem('aregoland_identity', JSON.stringify({
      deviceId: myId, displayName: 'Ich BX', publicKeyJwk: pub, privateKeyJwk: priv,
      createdAt: new Date().toISOString(),
    }));
    // FSK verifiziert → kein Onboarding-Screen.
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 12, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' }));
    const pkp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const ppub = await crypto.subtle.exportKey('jwk', pkp.publicKey);
    localStorage.setItem('aregoland_contacts', JSON.stringify([{
      deviceId: peerId, displayName: peerName, publicKeyJwk: ppub, addedAt: new Date().toISOString(),
    }]));
    const roomId = [myId, peerId].sort().join(':');
    localStorage.setItem('aregoland_chats', JSON.stringify([{
      id: peerId, name: peerName, avatarUrl: '', isGroup: false,
      lastMessage: '', roomId, time: '', sortKey: Date.now(), unreadCount: 1,
    }]));
    localStorage.setItem('aregoland_contact_statuses', JSON.stringify({ [peerId]: 'mutual' }));
  }, { myId: MY_ID, peerId: PEER_ID, peerName: PEER_NAME });
  await page.reload();
  await page.waitForTimeout(2500);
}

/** Das Chat-Eingabefeld — eindeutiger Marker, dass ein Chat geöffnet ist. */
const composer = (page: Page) => page.getByPlaceholder('Nachricht...', { exact: true });

function clickNotification(page: Page, detail: Record<string, unknown>) {
  return page.evaluate((d) => {
    window.dispatchEvent(new CustomEvent('aregolandnative:notification-clicked', { detail: d }));
  }, detail);
}

test('448bx-1: Klick mit chatId öffnet exakt diesen Chat', async ({ page }) => {
  await setup(page);
  // Vorher: Dashboard, kein Chat offen.
  await expect(composer(page)).toHaveCount(0);

  await clickNotification(page, { type: 'message', chatId: PEER_ID });
  await page.waitForTimeout(800);

  // Chat offen: Composer sichtbar UND Chat-Kopf mit dem richtigen Namen.
  await expect(composer(page)).toBeVisible();
  await expect(page.getByRole('heading', { name: PEER_NAME })).toBeVisible();
});

test('448bx-2: Klick ohne chatId führt in die Menschen-Liste', async ({ page }) => {
  await setup(page);

  await clickNotification(page, { type: 'message' });
  await page.waitForTimeout(800);

  // Menschen-Liste offen (eigene Überschrift), kein Chat-Composer.
  await expect(page.getByRole('heading', { name: 'Menschen' })).toBeVisible();
  await expect(composer(page)).toHaveCount(0);
});

test('448bx-3: Fremder Notification-Typ wird ignoriert (kein Chat)', async ({ page }) => {
  await setup(page);

  // Erinnerungs-Push o.ä. — trägt hier sogar eine chatId, ist aber kein 'message'.
  await clickNotification(page, { type: 'reminder', chatId: PEER_ID });
  await page.waitForTimeout(600);

  // Kein Chat geöffnet — der Handler greift nur bei type==='message'.
  await expect(composer(page)).toHaveCount(0);
});
