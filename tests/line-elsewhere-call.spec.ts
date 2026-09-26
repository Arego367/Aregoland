import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { seedFreshDevice } from './seed-device';

/**
 * The retreated tab tells the truth at the call button (Deckblatt 1902r).
 *
 * THE FINDING (1902p, item 5). Two tabs of one browser profile: one holds the
 * shared signaling line (Web Locks, card 4.123), the other stands back. From
 * the one standing back a call could still be started. It woke the other
 * side's device for a call that could never come, and after 20 s said
 * „Das liegt nicht an dir — versuch es gleich noch einmal". No retry helps;
 * only „Hier verwenden" does (P14, P16).
 *
 * MEASURED HERE, in the real app, two pages in ONE browser context (= two tabs,
 * one lock): in the tab standing back, a voice call fails within 3 s with the
 * banner's own text (A22), offers „Hier verwenden" right there, and sends no
 * wake to anybody (`/push/call`, `/push/wakeup` counted at the network). The
 * button moves the line: the tab standing back no longer stands back.
 *
 * Red on the code before 1902r: no reason for ~20 s, then the unreachable
 * text, and the wake went out.
 */

const BOOT_WAIT_MS = 30_000;
const DE = JSON.parse(readFileSync(new URL('../src/i18n/locales/de.json', import.meta.url), 'utf8'));
const ELSEWHERE_DESC = DE.settings.lineElsewhereDesc as string;
const ELSEWHERE_TITLE = DE.settings.lineElsewhereTitle as string;
const ELSEWHERE_ACTION = DE.settings.lineElsewhereAction as string;
const UNREACHABLE = DE.chat.call.errUnreachable as string;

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
    return { me: await makeAccount('Tab Tester'), peer: await makeAccount('Anna Anders') };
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
  }, seed, 'line-elsewhere-call');
  return seed.peer.displayName;
}

async function openChat(page: Page, name: string): Promise<void> {
  await page.getByTestId('dashboard-tile-menschen').click({ timeout: BOOT_WAIT_MS });
  const chatItem = page.getByText(name).first();
  await expect(chatItem, `Chat „${name}" kam nicht hoch`).toBeVisible({ timeout: BOOT_WAIT_MS });
  await chatItem.click();
  await expect(page.getByRole('textbox').last()).toBeVisible({ timeout: BOOT_WAIT_MS });
}

/** Count wakes leaving this page; answer them so nothing hangs. */
async function countWakes(page: Page): Promise<() => number> {
  let n = 0;
  await page.route(/\/push\/(call|wakeup)(\?|$)/, (r) => { n++; return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); });
  return () => n;
}

test('1902r: a call from the tab standing back wakes nobody and names the other tab at once', async ({ context }) => {
  test.setTimeout(120_000);
  const tab1 = await context.newPage();
  const name = await seedAdultWithChat(tab1);
  await tab1.reload();
  await openChat(tab1, name);
  // Tab 1 holds the line.
  await expect.poll(() => tab1.evaluate(async () =>
    (await import('/src/app/lib/signaling-line-state.ts')).isLineElsewhere()), { timeout: BOOT_WAIT_MS }).toBe(false);

  const tab2 = await context.newPage();
  const wakes = await countWakes(tab2);
  await tab2.goto('/');
  // The app comes back at the remembered spot — the chat tab 1 has open.
  await expect(tab2.getByText(name).first()).toBeVisible({ timeout: BOOT_WAIT_MS });
  await expect(tab2.getByRole('textbox').last()).toBeVisible({ timeout: BOOT_WAIT_MS });
  // Tab 2 stands back and says so in the banner row.
  await expect(tab2.getByText(ELSEWHERE_TITLE, { exact: true })).toBeVisible({ timeout: BOOT_WAIT_MS });

  await tab2.getByRole('button', { name: DE.chat.callAudio }).first().click();
  // The banner already says it once — the call's own refusal is the SECOND copy.
  await expect(tab2.getByText(ELSEWHERE_DESC), 'the call names the other tab at once').toHaveCount(2, { timeout: 3_000 });
  // The way out stands at the refusal itself (and once in the banner row).
  await expect(tab2.getByRole('button', { name: ELSEWHERE_ACTION })).toHaveCount(2);
  await tab2.waitForTimeout(3_000);
  expect(wakes(), 'no wake left the tab standing back').toBe(0);
  await expect(tab2.getByText(UNREACHABLE)).toHaveCount(0);

  // „Hier verwenden" at the refusal moves the line here.
  await tab2.getByRole('button', { name: ELSEWHERE_ACTION }).first().click();
  await expect.poll(() => tab2.evaluate(async () =>
    (await import('/src/app/lib/signaling-line-state.ts')).isLineElsewhere()), { timeout: 10_000 }).toBe(false);
  await expect.poll(() => tab1.evaluate(async () =>
    (await import('/src/app/lib/signaling-line-state.ts')).isLineElsewhere()), { timeout: 10_000 }).toBe(true);
  await expect(tab2.getByText(ELSEWHERE_TITLE, { exact: true })).toHaveCount(0);
});
