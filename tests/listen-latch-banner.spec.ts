import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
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
 *
 * AND A CALL (1966z). With the latch known to be down, a voice or video call
 * from the chat fails AT ONCE with the notice's own text — no call window over
 * the notice, no 15–20 s of „Sichere Verbindung wird erstellt …", no
 * „Gegenseite nicht erreicht". With the latch open and the other device
 * offline, today's unreachable text stays.
 *
 * WHILE IT WAITS (1966ad). A call tapped in the first moment after start waits
 * for the line. Turns the latch out to be down while it waits, the call ends in
 * that moment with the notice's reason and the dialing window closes. Opens the
 * latch normally instead, the call keeps waiting as before — no reason from the
 * latch, and against an offline device the unreachable text at the end.
 *
 * THE GROUP PROFILE (1966ae). Its call buttons get the reason from the group
 * call itself (`startGroupCall` in App.tsx) — before, they did nothing at all.
 *
 * Every other view, and every surface over the app: `listen-notice-views.spec.ts`.
 */

const BOOT_WAIT_MS = 30_000;

const DE = JSON.parse(readFileSync(new URL('../src/i18n/locales/de.json', import.meta.url), 'utf8'));
const LATCH = DE.listenLatch as Record<string, string>;
const UNREACHABLE = DE.chat.call.errUnreachable as string;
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
  await seedFreshDevice(page, (s: { me: { deviceId: string; displayName: string }; peer: { deviceId: string; displayName: string; publicKeyJwk: unknown } }) => {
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
    const now = new Date().toISOString();
    localStorage.setItem('aregoland_group_meta', JSON.stringify({ 'latch-group': { id: 'latch-group', name: 'Riegel-Gruppe', createdAt: now } }));
    localStorage.setItem('aregoland_group_members', JSON.stringify({ 'latch-group': [
      { deviceId: s.me.deviceId, displayName: s.me.displayName, role: 'owner' },
      { deviceId: s.peer.deviceId, displayName: s.peer.displayName, role: 'member' },
    ] }));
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

/** Tap a call button in the open chat and check it fails at once with `reason`. */
async function expectCallFailsAtOnce(page: Page, button: string, reason: string, noticeTitle: string): Promise<void> {
  const started = Date.now();
  await page.getByRole('button', { name: button }).first().click();
  // The notice already says it once — the call's own reason is the SECOND copy.
  await expect(page.getByText(reason, { exact: true })).toHaveCount(2, { timeout: 3000 });
  expect(Date.now() - started, `${button}: the reason came late`).toBeLessThan(3000);
  // No call window, and nothing claims the other side was not reached.
  await expect(page.getByText(UNREACHABLE)).toHaveCount(0);
  await expect(page.getByText(/Sichere Verbindung wird erstellt/)).toHaveCount(0);
  await expectNoticeVisible(page, noticeTitle);
}

test('1966z: the piece cannot be loaded — a voice and a video call fail at once with the notice\'s reason', async ({ page }) => {
  const name = await seedAdultWithChat(page);
  await page.route(PIECE, (route) => route.abort());
  await page.goto('/');
  await expectNoticeVisible(page, LATCH.loadTitle);
  await openChat(page, name);
  await expectCallFailsAtOnce(page, DE.chat.callAudio, LATCH.loadDesc, LATCH.loadTitle);
  await expectCallFailsAtOnce(page, DE.chat.callVideo, LATCH.loadDesc, LATCH.loadTitle);
});

test('1966z: the setup fails — a voice call fails at once with the notice\'s reason', async ({ page }) => {
  const name = await seedAdultWithChat(page);
  await page.route(PIECE, () => { /* never answered */ });
  await page.goto('/');
  await expect(page.getByTestId('dashboard-tile-menschen')).toBeVisible({ timeout: BOOT_WAIT_MS });
  await page.evaluate(async () => {
    const latch = await import('/src/app/lib/listen-latch.ts');
    latch.reportListenSetupFailure(new Error('probe: setup threw'));
  });
  await openChat(page, name);
  await expectCallFailsAtOnce(page, DE.chat.callAudio, LATCH.desc, LATCH.title);
});

test('1966z: the latch open and the other device offline — the unreachable text stays', async ({ page }) => {
  test.setTimeout(90_000);
  const name = await seedAdultWithChat(page);
  await page.goto('/');
  await openChat(page, name);
  // Wait until the latch has opened — only then is this the „open" case.
  await page.waitForFunction(async () => {
    const latch = await import('/src/app/lib/listen-latch.ts');
    return latch.isListening();
  }, null, { timeout: BOOT_WAIT_MS });
  await page.getByRole('button', { name: DE.chat.callAudio }).first().click();
  await expect(page.getByText(UNREACHABLE)).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText(LATCH.title, { exact: true })).toHaveCount(0);
});

/** Hold the background piece until `release()` — the latch stays shut, but not failed. */
async function holdPiece(page: Page): Promise<() => void> {
  let release!: () => void;
  const released = new Promise<void>((r) => { release = r; });
  await page.route(PIECE, async (route) => { await released; await route.continue(); });
  return release;
}

test('1966ad: a call waiting in the first moment ends at once when the latch turns out to be down', async ({ page }) => {
  test.setTimeout(90_000);
  const name = await seedAdultWithChat(page);
  await holdPiece(page);
  await page.goto('/');
  await openChat(page, name);
  // The first moment: the latch is shut, but nothing is known to fail yet.
  expect(await page.evaluate(async () => (await import('/src/app/lib/listen-latch.ts')).listenLatchFailure())).toBeNull();
  await page.getByRole('button', { name: DE.chat.callAudio }).first().click();
  await expect(page.getByText(/Sichere Verbindung wird erstellt/).first(), 'the call does not wait — the case is not reached')
    .toBeVisible({ timeout: 5000 });
  await page.waitForTimeout(1500);
  const failedAt = Date.now();
  await page.evaluate(async () => {
    (await import('/src/app/lib/listen-latch.ts')).reportListenSetupFailure(new Error('probe: setup threw while a call waited'));
  });
  await expect(page.getByText(LATCH.desc, { exact: true })).toHaveCount(2, { timeout: 3000 });
  expect(Date.now() - failedAt, 'the reason came late').toBeLessThan(3000);
  await expect(page.getByText(/Sichere Verbindung wird erstellt/)).toHaveCount(0);
  // Past the old 20-s window: nothing blames the other side afterwards.
  await page.waitForTimeout(21_000);
  await expect(page.getByText(UNREACHABLE)).toHaveCount(0);
  await expectNoticeVisible(page, LATCH.title);
});

test('1966ad: a call waiting in the first moment keeps waiting when the latch opens normally', async ({ page }) => {
  test.setTimeout(90_000);
  const name = await seedAdultWithChat(page);
  const release = await holdPiece(page);
  await page.goto('/');
  await openChat(page, name);
  await page.getByRole('button', { name: DE.chat.callAudio }).first().click();
  await expect(page.getByText(/Sichere Verbindung wird erstellt/).first()).toBeVisible({ timeout: 5000 });
  release();
  await page.waitForFunction(async () => (await import('/src/app/lib/listen-latch.ts')).isListening(), null, { timeout: BOOT_WAIT_MS });
  // Still waiting on the line — the latch gave no reason.
  await expect(page.getByText(/Sichere Verbindung wird erstellt/).first()).toBeVisible();
  await expect(page.getByText(LATCH.desc, { exact: true })).toHaveCount(0);
  // The other device is offline: today's text at the end, not the latch's.
  await expect(page.getByText(UNREACHABLE)).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText(LATCH.title, { exact: true })).toHaveCount(0);
});

test('1966ae: the group profile call buttons say why when the latch is down', async ({ page }) => {
  await seedAdultWithChat(page);
  await page.route(PIECE, (route) => route.abort());
  await page.goto('/');
  await expectNoticeVisible(page, LATCH.loadTitle);
  await page.evaluate(() => {
    localStorage.setItem('aregoland_last_spot', JSON.stringify({ screen: 'groupProfile', groupId: 'latch-group', at: Date.now() }));
  });
  await page.reload();
  await expect(page.getByText('Riegel-Gruppe').first()).toBeVisible({ timeout: BOOT_WAIT_MS });
  for (const label of [DE.groupProfile.call, DE.groupProfile.video]) {
    await page.getByRole('button', { name: label, exact: true }).click();
    await expect(page.getByText(LATCH.loadDesc, { exact: true }), `${label}: no reason`).toHaveCount(2, { timeout: 3000 });
    await expect(page.locator('#gruppen-anruf-absage')).toHaveText(LATCH.loadDesc);
  }
  await expectNoticeVisible(page, LATCH.loadTitle);
});
