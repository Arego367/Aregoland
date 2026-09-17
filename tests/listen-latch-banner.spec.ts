import { test, expect, type Page } from '@playwright/test';
import { seedFreshDevice } from './seed-device';

/**
 * The shut-latch notice stands where the user is — also inside an open chat
 * (Deckblatt 1966, finding 1966r, card 0.35).
 *
 * THE FALL. The notice stood among the other banners inside the screen area. A
 * chat fills that area and scrolls to its newest message, and the notice ended
 * up above the visible part (measured at `y = -100`): hidden exactly where the
 * user notices that nobody writes (P14). It is now its own row above the screen
 * area.
 *
 * Two cases, each driven into a chat:
 *   1. the background piece cannot be loaded — the notice says so, including
 *      that some windows do not open (every surface in the piece is missing);
 *   2. the piece is still out and its setup reports a failure — the notice says
 *      that messages and calls do not arrive.
 * The 30-s case shows the same component in the same place; its timer is not
 * waited for here.
 *
 * Checked is what the user sees: the title is in the viewport, and the point
 * at its centre belongs to the notice, not to a screen lying over it.
 */

const BOOT_WAIT_MS = 30_000;
const PIECE = '**/src/app/components/BackgroundPiece.tsx*';

async function seedAdultWithChat(page: Page): Promise<string> {
  await page.goto('/');
  const seed = await page.evaluate(async () => {
    const { deriveDeviceIdFromJwk } = await import('/src/app/auth/crypto.ts');
    const makeAccount = async (displayName: string) => {
      const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      const publicKeyJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
      const privateKeyJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
      return { displayName, publicKeyJwk, privateKeyJwk, deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), createdAt: new Date().toISOString() };
    };
    return { me: await makeAccount('Latch Tester'), peer: await makeAccount('Berta Beispiel') };
  });
  await seedFreshDevice(page, (s: { me: { deviceId: string }; peer: { deviceId: string; displayName: string; publicKeyJwk: unknown } }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify(s.me));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'self' }));
    localStorage.setItem('aregoland_onboarding_done', '1');
    localStorage.setItem('aregoland_contacts', JSON.stringify([{
      deviceId: s.peer.deviceId, displayName: s.peer.displayName, publicKeyJwk: s.peer.publicKeyJwk, addedAt: new Date().toISOString(),
    }]));
    localStorage.setItem('aregoland_contact_status', JSON.stringify({ [s.peer.deviceId]: 'mutual' }));
    localStorage.setItem('aregoland_chats', JSON.stringify([{
      id: s.peer.deviceId, name: s.peer.displayName, avatarUrl: '', isGroup: false, lastMessage: 'Hallo',
      roomId: [s.peer.deviceId, s.me.deviceId].sort().join(':'), time: '10:00', sortKey: Date.now(), unreadCount: 0,
    }]));
  }, seed, 'latch-banner-chat');
  return seed.peer.displayName;
}

async function openChat(page: Page, name: string): Promise<void> {
  await page.getByTestId('dashboard-tile-menschen').click({ timeout: BOOT_WAIT_MS });
  const chatItem = page.getByText(name).first();
  await expect(chatItem, `Chat „${name}" kam nicht hoch`).toBeVisible({ timeout: BOOT_WAIT_MS });
  await chatItem.click();
  // The chat's composer is there — we are really inside the chat.
  await expect(page.getByRole('textbox').last()).toBeVisible({ timeout: BOOT_WAIT_MS });
}

/** The notice's title is on screen and nothing lies over it. */
async function expectNoticeVisible(page: Page, title: string): Promise<void> {
  const heading = page.getByText(title, { exact: true });
  await expect(heading).toBeVisible({ timeout: BOOT_WAIT_MS });
  await expect(heading).toBeInViewport();
  const onTop = await heading.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit && (el === hit || el.contains(hit) || hit.contains(el));
  });
  expect(onTop, `„${title}" is covered by something else`).toBe(true);
}

test('the piece cannot be loaded: the notice stands, also inside the chat', async ({ page }) => {
  const name = await seedAdultWithChat(page);
  await page.route(PIECE, (route) => route.abort());
  await page.goto('/');
  const title = 'Die App ist nicht vollständig gestartet';
  await expectNoticeVisible(page, title);
  await openChat(page, name);
  await expectNoticeVisible(page, title);
});

test('the setup fails while the piece is out: the notice stands, also inside the chat', async ({ page }) => {
  const name = await seedAdultWithChat(page);
  // Hold the piece: its setup has not run, the latch is shut.
  await page.route(PIECE, () => { /* never answered */ });
  await page.goto('/');
  await expect(page.getByTestId('dashboard-tile-menschen')).toBeVisible({ timeout: BOOT_WAIT_MS });
  await page.evaluate(async () => {
    const latch = await import('/src/app/lib/listen-latch.ts');
    latch.reportListenSetupFailure(new Error('probe: setup threw'));
  });
  const title = 'Nachrichten kommen gerade nicht an';
  await expectNoticeVisible(page, title);
  await openChat(page, name);
  await expectNoticeVisible(page, title);
});
