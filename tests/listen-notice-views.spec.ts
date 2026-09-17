import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { seedFreshDevice } from './seed-device';
import { fixedSurfaces, surfaceForm } from './fixed-surfaces.mjs';

/**
 * The shut-latch notice stays in view and on top — on EVERY view, whatever the
 * view does (Deckblatt 1966, findings 1966af/1966aj, card 0.35).
 *
 * THE FALL. In a house channel the notice stood at `y = -116`: the channel jumps
 * to its newest message with `scrollIntoView`, and `#root` — `overflow: hidden`,
 * scrollable by code — moved the whole shell up. The earlier check (1966r) only
 * opened a 1:1 chat, the one view that happened not to do this.
 *
 * WHICH VIEWS, AND WHERE THE LIST COMES FROM. Not from a list in this file:
 *   - the screens are the keys of `SCREEN_CHUNKS` (`src/app/screen-chunks.ts`,
 *     the directory App.tsx loads its screens from) plus `dashboard`, which that
 *     directory leaves out on purpose — read from the running app, so a new
 *     screen is checked the day it is registered;
 *   - inside them, the two views that fill a screen with a scrolling message
 *     list: the chat (`chatConversation`, opened with a chat) and a house channel
 *     (`spaces`, opened with a channel);
 *   - the surfaces that lie over the app are every `fixed` surface in the source,
 *     read by `tests/fixed-surfaces.mjs` — each form is rendered here in the
 *     running app, with content taller than the window.
 * Each screen is reached the way the app reaches it after a restart: through the
 * remembered spot (`ui-restore.ts`). `qrcode` is not restorable (a camera scanner
 * must not open by itself) and is opened through the account menu instead.
 *
 * WHAT IS CHECKED on every view, with the background piece not loadable (the
 * notice stands at once):
 *   1. the app really is on that view (`data-screen`, and the chat or channel
 *      itself where one is meant);
 *   2. the notice is inside the window, and at its corners and centre the
 *      element under the point belongs to the notice;
 *   3. „whatever the view does": every ancestor of the notice is told to scroll,
 *      the last element of the view is scrolled into view, the window scrolls —
 *      the notice does not move a pixel, and 2. holds again;
 *   4. no element fixed to the window, visible, intersects the notice.
 * The locks and update constraints cover everything, the notice included (S16);
 * none of them is up here, and `listen-notice-cover.smoke.mjs` holds them apart.
 */

const BOOT_WAIT_MS = 30_000;
const DE = JSON.parse(readFileSync(new URL('../src/i18n/locales/de.json', import.meta.url), 'utf8'));
const LOAD_TITLE = DE.listenLatch.loadTitle as string;
const PIECE = '**/src/app/components/BackgroundPiece.tsx*';

const SPACE_ID = 'latch-notice-space';
const CHANNEL_ID = `ch-global-${SPACE_ID}`;
const CHANNEL_NAME = 'Hinweis-Kanal';
const GROUP_ID = 'latch-notice-group';

interface Seeded { meId: string; peerId: string; peerName: string }

async function seed(page: Page): Promise<Seeded> {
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
async function screenNames(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const { SCREEN_CHUNKS } = await import('/src/app/screen-chunks.ts');
    return ['dashboard', ...Object.keys(SCREEN_CHUNKS)];
  });
}

interface NoticeState { top: number; bottom: number; covered: string[] }

/** Where the notice is, and which of its sample points something else covers. */
async function noticeState(page: Page): Promise<NoticeState> {
  const heading = page.getByText(LOAD_TITLE, { exact: true });
  await expect(heading).toBeVisible({ timeout: BOOT_WAIT_MS });
  return heading.evaluate((title) => {
    const card = (title.closest('[data-live-region]') as HTMLElement | null) ?? title;
    const r = card.getBoundingClientRect();
    const inset = 6;
    const points: [string, number, number][] = [
      ['centre of title', title.getBoundingClientRect().left + title.getBoundingClientRect().width / 2, title.getBoundingClientRect().top + title.getBoundingClientRect().height / 2],
      ['top left', r.left + inset + 12, r.top + inset + 12],
      ['top right', r.right - inset - 12, r.top + inset + 12],
      ['bottom left', r.left + inset + 12, r.bottom - inset],
      ['bottom right', r.right - inset - 12, r.bottom - inset],
    ];
    const covered: string[] = [];
    for (const [name, x, y] of points) {
      const hit = document.elementFromPoint(x, y);
      if (!hit || !(card === hit || card.contains(hit))) covered.push(`${name} → ${hit ? `${hit.tagName}.${String(hit.className).slice(0, 60)}` : 'outside the window'}`);
    }
    return { top: r.top, bottom: r.bottom, covered };
  });
}

/** Everything a view could do to the notice from inside, done at once. */
async function attackFromInside(page: Page): Promise<void> {
  await page.getByText(LOAD_TITLE, { exact: true }).evaluate((title) => {
    for (let el: HTMLElement | null = title.parentElement; el; el = el.parentElement) {
      el.scrollTop = 100_000;
      el.scrollLeft = 100_000;
    }
    const area = document.querySelector<HTMLElement>('#root [data-live-region]')?.closest('div.shrink-0')?.nextElementSibling as HTMLElement | null;
    const all = area ? area.querySelectorAll<HTMLElement>('*') : document.querySelectorAll<HTMLElement>('body *');
    all[all.length - 1]?.scrollIntoView({ block: 'end' });
    all[0]?.scrollIntoView({ block: 'start' });
    window.scrollTo(0, 100_000);
    document.scrollingElement?.scrollTo(0, 100_000);
  });
}

/** Visible elements fixed to the window that intersect the notice. */
async function fixedOverNotice(page: Page): Promise<string[]> {
  return page.getByText(LOAD_TITLE, { exact: true }).evaluate((title) => {
    const card = (title.closest('[data-live-region]') as HTMLElement | null) ?? title;
    const n = card.getBoundingClientRect();
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
      const cs = getComputedStyle(el);
      if (cs.position !== 'fixed' || cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.bottom <= n.top || r.top >= n.bottom || r.right <= n.left || r.left >= n.right) continue;
      out.push(`${el.tagName}.${String(el.className).slice(0, 80)} (${Math.round(r.top)}–${Math.round(r.bottom)})`);
    }
    return out;
  });
}

async function checkView(page: Page, label: string): Promise<void> {
  // The boot splash fades out after the first app frame and removes itself
  // (`boot-splash.ts`) — it is the start, not a surface over the view.
  await page.waitForFunction(() => !document.getElementById('boot-splash'), null, { timeout: BOOT_WAIT_MS });
  const before = await noticeState(page);
  expect(before.top, `${label}: the notice is above the window`).toBeGreaterThanOrEqual(0);
  expect(before.covered, `${label}: something lies over the notice`).toEqual([]);
  expect(await fixedOverNotice(page), `${label}: a fixed surface intersects the notice`).toEqual([]);
  await attackFromInside(page);
  const after = await noticeState(page);
  expect(after.top, `${label}: scrolling from inside moved the notice`).toBe(before.top);
  expect(after.covered, `${label}: after scrolling something lies over the notice`).toEqual([]);
}

/** Land on a view through the remembered spot, the way a restart does. */
async function landOn(page: Page, spot: Record<string, unknown>): Promise<void> {
  await page.evaluate((s) => {
    localStorage.setItem('aregoland_last_spot', JSON.stringify({ ...s, at: Date.now() }));
  }, spot);
  await page.reload();
  await page.waitForFunction((screen) => document.documentElement.dataset.screen === screen, spot.screen, { timeout: BOOT_WAIT_MS });
}

test('every screen, the chat and a house channel: the notice stays in view and on top', async ({ page }) => {
  test.setTimeout(600_000);
  const s = await seed(page);
  await page.route(PIECE, (route) => route.abort());
  await page.goto('/');
  await noticeState(page);

  const screens = await screenNames(page);
  // A reader that finds nothing would check nothing — the directory has well over a dozen.
  expect(screens.length, 'SCREEN_CHUNKS could not be read').toBeGreaterThan(12);
  const checked: string[] = [];

  for (const screen of screens) {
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
    await checkView(page, screen);
    checked.push(screen);
  }
  expect(checked).toEqual(screens);
});

test('every fixed surface form from the source stays below the notice', async ({ page }) => {
  test.setTimeout(120_000);
  await seed(page);
  await page.route(PIECE, (route) => route.abort());
  await page.goto('/');
  await noticeState(page);

  const forms = fixedSurfaces().filter((f) => f.kind === 'class' && surfaceForm(f) !== 'gate' && surfaceForm(f) !== 'invisible');
  expect(forms.length, 'fixed-surfaces.mjs found no forms').toBeGreaterThan(15);

  const results = await page.getByText(LOAD_TITLE, { exact: true }).evaluate((title, list) => {
    const card = (title.closest('[data-live-region]') as HTMLElement | null) ?? title;
    const n = card.getBoundingClientRect();
    return list.map((f) => {
      const box = document.createElement('div');
      box.className = f.text;
      // Taller than the window: a height cap or an edge must hold it, not luck.
      const filler = document.createElement('div');
      filler.style.height = '300vh';
      filler.style.width = '100vw';
      box.appendChild(filler);
      document.body.appendChild(box);
      const r = box.getBoundingClientRect();
      const fixed = getComputedStyle(box).position === 'fixed';
      box.remove();
      return { where: `${f.file}:${f.line}`, fixed, top: Math.round(r.top), notice: Math.round(n.bottom), overlaps: r.top < n.bottom - 0.5 };
    });
  }, forms.map((f) => ({ file: f.file, line: f.line, text: f.text })));

  for (const r of results) {
    expect(r.fixed, `${r.where}: the form did not become fixed — its classes were not built, the probe measures nothing`).toBe(true);
    expect(r.overlaps, `${r.where}: top ${r.top} px lies over the notice (bottom ${r.notice} px)`).toBe(false);
  }
});
