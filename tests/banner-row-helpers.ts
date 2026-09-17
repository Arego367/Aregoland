import { expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { seedFreshDevice } from './seed-device';

/**
 * Shared ground for the two runs that measure the shell's banner row with the
 * shut-latch notice standing in it (Deckblatt 1966): one seeded device with a
 * chat, a group and a house channel, and the way to every view.
 *
 * `tests/listen-notice-views.spec.ts` — nothing covers the notice, nothing
 * scrolls it away. `tests/banner-row-reflow.spec.ts` — at 400 % zoom the row
 * keeps its bound and everything stays reachable (1966an).
 *
 * WHERE THE VIEW LIST COMES FROM: the keys of `SCREEN_CHUNKS` in the RUNNING app
 * plus `dashboard`, which that directory leaves out on purpose. So a new screen
 * is measured the day it is registered, without anyone adding it here. Each view
 * is reached the way the app reaches it after a restart — through the remembered
 * spot (`ui-restore.ts`); `qrcode` is not restorable (a camera scanner must not
 * open by itself) and goes through the account menu.
 */

export const BOOT_WAIT_MS = 30_000;
export const DE = JSON.parse(readFileSync(new URL('../src/i18n/locales/de.json', import.meta.url), 'utf8'));
export const LOAD_TITLE = DE.listenLatch.loadTitle as string;
export const PIECE = '**/src/app/components/BackgroundPiece.tsx*';

export const SPACE_ID = 'latch-notice-space';
export const CHANNEL_ID = `ch-global-${SPACE_ID}`;
export const CHANNEL_NAME = 'Hinweis-Kanal';
export const GROUP_ID = 'latch-notice-group';

export interface Seeded { meId: string; peerId: string; peerName: string }

export async function seed(page: Page): Promise<Seeded> {
  await page.goto('/');
  const accounts = await page.evaluate(async () => {
    const { deriveDeviceIdFromJwk } = await import('/src/app/auth/crypto.ts');
    const make = async (displayName: string) => {
      const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      const publicKeyJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
      const privateKeyJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
      return { displayName, publicKeyJwk, privateKeyJwk, deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), createdAt: new Date().toISOString() };
    };
    return { me: await make('Hinweis Tester'), peer: await make('Berta Beispiel') };
  });
  await seedFreshDevice(page, (s: {
    me: { deviceId: string; displayName: string }; peer: { deviceId: string; displayName: string; publicKeyJwk: unknown };
    space: { id: string; channel: string; channelName: string }; groupId: string;
  }) => {
    const now = new Date().toISOString();
    localStorage.setItem('aregoland_identity', JSON.stringify(s.me));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: now, method: 'self' }));
    localStorage.setItem('aregoland_onboarding_done', '1');
    localStorage.setItem('aregoland_contacts', JSON.stringify([{
      deviceId: s.peer.deviceId, displayName: s.peer.displayName, publicKeyJwk: s.peer.publicKeyJwk, addedAt: now,
    }]));
    localStorage.setItem('aregoland_contact_status', JSON.stringify({ [s.peer.deviceId]: 'mutual' }));
    localStorage.setItem('aregoland_chats', JSON.stringify([{
      id: s.peer.deviceId, name: s.peer.displayName, avatarUrl: '', isGroup: false, lastMessage: 'Hallo',
      roomId: [s.peer.deviceId, s.me.deviceId].sort().join(':'), time: '10:00', sortKey: Date.now(), unreadCount: 0,
    }]));
    localStorage.setItem('aregoland_group_meta', JSON.stringify({ [s.groupId]: { id: s.groupId, name: 'Hinweis-Gruppe', createdAt: now } }));
    localStorage.setItem('aregoland_group_members', JSON.stringify({ [s.groupId]: [
      { deviceId: s.me.deviceId, displayName: s.me.displayName, role: 'owner' },
      { deviceId: s.peer.deviceId, displayName: s.peer.displayName, role: 'member' },
    ] }));
    localStorage.setItem('aregoland_spaces', JSON.stringify([{
      id: s.space.id, name: 'Hinweis-Haus', description: 'Test', template: 'school',
      color: 'from-blue-600 via-purple-600 to-indigo-700', identityRule: 'real_name',
      founderId: s.me.deviceId, createdAt: now, visibility: 'private', fsk: 18,
      members: [{ deviceId: s.me.deviceId, displayName: s.me.displayName, role: 'founder', roles: ['founder'], joinedAt: now }],
      posts: [],
      channels: [{
        id: s.space.channel, spaceId: s.space.id, name: s.space.channelName, isGlobal: true,
        readRoles: ['founder', 'admin', 'guest'], writeRoles: ['founder', 'admin'], public: true, createdAt: now, unreadCount: 0,
      }],
      rooms: [], customRoles: [], tags: [],
      features: {
        channels: true, rooms: true, tasks: true, events: true, news: true, timetable: true,
        absence: true, customRoles: true, fsk: true, publicVisibility: true, identityRule: true,
      },
    }]));
    localStorage.setItem('aregoland_spaces_order', JSON.stringify([s.space.id]));
  }, { ...accounts, space: { id: SPACE_ID, channel: CHANNEL_ID, channelName: CHANNEL_NAME }, groupId: GROUP_ID }, 'latch-notice-views');
  return { meId: accounts.me.deviceId, peerId: accounts.peer.deviceId, peerName: accounts.peer.displayName };
}

/** The view names — from the running app's own screen directory. */
export async function screenNames(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const { SCREEN_CHUNKS } = await import('/src/app/screen-chunks.ts');
    return ['dashboard', ...Object.keys(SCREEN_CHUNKS)];
  });
}


/** Land on a view through the remembered spot, the way a restart does. */
export async function landOn(page: Page, spot: Record<string, unknown>): Promise<void> {
  await page.evaluate((s) => {
    localStorage.setItem('aregoland_last_spot', JSON.stringify({ ...s, at: Date.now() }));
  }, spot);
  await page.reload();
  await page.waitForFunction((screen) => document.documentElement.dataset.screen === screen, spot.screen, { timeout: BOOT_WAIT_MS });
}

/** Open one view and wait until it really stands — the chat, the channel, the group. */
export async function openView(page: Page, screen: string, s: Seeded): Promise<void> {
  if (screen === 'qrcode') {
    await landOn(page, { screen: 'dashboard' });
    await page.getByRole('button', { name: DE.common.menu }).first().click({ timeout: BOOT_WAIT_MS });
    await page.getByRole('menuitem', { name: DE.common.qrCode }).first().click();
    await page.waitForFunction(() => document.documentElement.dataset.screen === 'qrcode', null, { timeout: BOOT_WAIT_MS });
    // The menu fades out and holds the app still until it is gone.
    await expect(page.getByRole('menu')).toHaveCount(0, { timeout: BOOT_WAIT_MS });
    await page.waitForFunction(() => document.body.style.pointerEvents !== 'none', null, { timeout: BOOT_WAIT_MS });
  } else if (screen === 'chatConversation') {
    await landOn(page, { screen, chat: { id: s.peerId, name: s.peerName, avatarUrl: '', isGroup: false, roomId: [s.peerId, s.meId].sort().join(':') } });
    await expect(page.getByRole('textbox').last(), 'the chat did not open').toBeVisible({ timeout: BOOT_WAIT_MS });
  } else if (screen === 'groupProfile') {
    await landOn(page, { screen, groupId: GROUP_ID });
    await expect(page.getByText('Hinweis-Gruppe').first(), 'the group profile did not open').toBeVisible({ timeout: BOOT_WAIT_MS });
  } else if (screen === 'spaces') {
    // The house channel — the view of 1966af.
    await landOn(page, { screen, space: { spaceId: SPACE_ID, channelId: CHANNEL_ID } });
    await expect(page.locator('header').getByText(CHANNEL_NAME), 'the house channel did not open').toBeVisible({ timeout: BOOT_WAIT_MS });
  } else {
    await landOn(page, { screen });
  }
  // The boot splash fades out after the first app frame and removes itself
  // (`boot-splash.ts`) — it is the start, not a surface over the view.
  await page.waitForFunction(() => !document.getElementById('boot-splash'), null, { timeout: BOOT_WAIT_MS });
}
