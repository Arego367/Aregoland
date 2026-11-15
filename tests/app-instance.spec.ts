import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { seedFreshDevice } from './seed-device';

/**
 * One running app per browser profile (Deckblatt 1902z, card 4.123).
 *
 * THE FINDINGS (1902x, real app, two tabs of one profile):
 *   1. Ben wrote B2 in the second tab; later his chat was A1,B1,A2,A3,B3 — B2
 *      gone from his device (L6). Cause: every tab keeps its own copy in
 *      memory and writes the whole of it back (`saveHistory`), so the tab that
 *      never saw B2 overwrote it.
 *   2. The tab standing back showed a stale chat.
 *   3. Sending from it still woke the other side (`/push/wakeup`).
 *   4. It joined rooms at boot before it knew it stood back.
 *
 * NOW only the tab holding the app lock (`app-instance.ts`) runs the app. A
 * second tab shows the start screen with the reason and „Hier verwenden" and
 * runs nothing — measured here: no composer, no signaling socket, no push
 * request. „Hier verwenden" moves the app over without an overlap; when the
 * holding tab closes, the waiting one starts by itself. And the message
 * written in each tab survives, whatever order they close in: B1 (tab 1), B2
 * (tab 2 after taking over), B3 (tab 1 after getting it back) all stand in a
 * fresh tab at the end.
 *
 * Red on the code before 1902z: the second tab runs the app at once.
 */

const BOOT_WAIT_MS = 30_000;
const DE = JSON.parse(readFileSync(new URL('../src/i18n/locales/de.json', import.meta.url), 'utf8'));
const SRC = readFileSync(new URL('../src/app/lib/app-instance.ts', import.meta.url), 'utf8');
const TITLE = DE.settings.lineElsewhereTitle as string;
const ACTION = DE.settings.lineElsewhereAction as string;
const COMPOSER = DE.chat.input.label as string;

async function seed(page: Page): Promise<string> {
  await page.goto('/');
  const s = await page.evaluate(async () => {
    const { deriveDeviceIdFromJwk } = await import('/src/app/auth/crypto.ts');
    const makeAccount = async (displayName: string) => {
      const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      const publicKeyJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
      const privateKeyJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
      return { displayName, publicKeyJwk, privateKeyJwk, deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), createdAt: new Date().toISOString() };
    };
    return { me: await makeAccount('Ben Tabs'), peer: await makeAccount('Anna Anders') };
  });
  await seedFreshDevice(page, (x: { me: { deviceId: string }; peer: { deviceId: string; displayName: string; publicKeyJwk: unknown } }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify(x.me));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'self' }));
    localStorage.setItem('aregoland_onboarding_done', '1');
    localStorage.setItem('aregoland_contacts', JSON.stringify([{
      deviceId: x.peer.deviceId, displayName: x.peer.displayName, publicKeyJwk: x.peer.publicKeyJwk, addedAt: new Date().toISOString(),
    }]));
    localStorage.setItem('aregoland_contact_status', JSON.stringify({ [x.peer.deviceId]: 'mutual' }));
    localStorage.setItem('aregoland_chats', JSON.stringify([{
      id: x.peer.deviceId, name: x.peer.displayName, avatarUrl: '', isGroup: false, lastMessage: 'Hallo',
      roomId: [x.peer.deviceId, x.me.deviceId].sort().join(':'), time: '10:00', sortKey: Date.now(), unreadCount: 0,
    }]));
  }, s, 'app-instance');
  return s.peer.displayName;
}

/**
 * The chat's composer, by its name — never „the last textbox on the page": a
 * surface mounted later (lazy, hidden) can stand after it in the DOM, and a
 * `fill` on a hidden field waits without end (measured 1902az under load).
 */
const composerOf = (page: Page) => page.getByRole('textbox', { name: COMPOSER });

/**
 * Into the chat, bounded. The app comes back at the remembered spot — under
 * load it can show the dashboard first and switch to the chat a moment later,
 * so a click on the dashboard tile may hit a tile that is going away (1902az).
 * Hence a loop that asks for the composer each round and only clicks what
 * stands there, each click with its own bound.
 */
async function inChat(page: Page, name: string, step: string): Promise<void> {
  const composer = composerOf(page);
  const deadline = Date.now() + BOOT_WAIT_MS * 2;
  while (!(await composer.isVisible())) {
    if (Date.now() > deadline) throw new Error(`${step}: the chat with ${name} did not open within ${BOOT_WAIT_MS * 2} ms`);
    const tile = page.getByTestId('dashboard-tile-menschen');
    const item = page.getByText(name).first();
    if (await tile.isVisible()) await tile.click({ timeout: 5_000 }).catch(() => {});
    else if (await item.isVisible()) await item.click({ timeout: 5_000 }).catch(() => {});
    await page.waitForTimeout(250);
  }
}

async function write(page: Page, text: string, step: string): Promise<void> {
  const composer = composerOf(page);
  await expect(composer, `${step}: the composer can be typed in (P16)`).toBeEditable({ timeout: BOOT_WAIT_MS });
  await composer.fill(text, { timeout: BOOT_WAIT_MS });
  await composer.press('Enter', { timeout: BOOT_WAIT_MS });
  await expect(page.getByText(text).first(), `${step}: the message stands in the chat`).toBeVisible({ timeout: BOOT_WAIT_MS });
  await page.waitForTimeout(500); // let the write land
}

/** Count signaling sockets and push requests per page. */
async function watch(ctx: BrowserContext): Promise<void> {
  await ctx.addInitScript(() => {
    const w = window as any;
    w.__sockets = 0;
    const Orig = window.WebSocket;
    // @ts-expect-error — test shim
    window.WebSocket = class extends Orig {
      constructor(url: string | URL, protocols?: string | string[]) {
        if (String(url).includes('/ws-signal')) w.__sockets++;
        super(url, protocols);
      }
    };
  });
}

async function expectStandsBack(page: Page): Promise<void> {
  await expect(page.getByText(TITLE, { exact: true })).toBeVisible({ timeout: BOOT_WAIT_MS });
  await expect(page.getByRole('button', { name: ACTION })).toBeVisible();
  await expect(page.getByRole('textbox')).toHaveCount(0, { timeout: BOOT_WAIT_MS });
}

test('the start screen names the banner title and button (A22)', () => {
  expect(SRC).toContain(`title: "${TITLE}"`);
  expect(SRC).toContain(`action: "${ACTION}"`);
});

test('1902z: one running app per profile — the second tab stands back and nothing written is lost', async ({ browser }) => {
  test.setTimeout(240_000);
  const ctx = await browser.newContext();
  await ctx.addInitScript(() => localStorage.setItem('aregoland_language', 'de'));
  await watch(ctx);
  let pushFromTab2 = 0;

  const tab1 = await ctx.newPage();
  const name = await seed(tab1);
  await tab1.reload();
  await inChat(tab1, name, 'tab 1 at start');
  await write(tab1, 'B1 aus Tab eins', 'tab 1 writes B1');

  // A second tab: it does not start the app.
  const tab2 = await ctx.newPage();
  await tab2.route(/\/push\//, (r) => { pushFromTab2++; return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); });
  await tab2.goto('/');
  await expectStandsBack(tab2);
  await tab2.waitForTimeout(8_000);
  expect(await tab2.evaluate(() => (window as any).__sockets), 'tab 2: no signaling socket').toBe(0);
  expect(pushFromTab2, 'tab 2: no push request').toBe(0);
  await expectStandsBack(tab2);

  // „Hier verwenden": tab 1 stands back, tab 2 starts.
  await tab2.getByRole('button', { name: ACTION }).click({ timeout: BOOT_WAIT_MS });
  await expectStandsBack(tab1);
  await inChat(tab2, name, 'tab 2 after „Hier verwenden"');
  await expect(tab2.getByText('B1 aus Tab eins').first(), 'tab 2 reads what tab 1 wrote').toBeVisible();
  await write(tab2, 'B2 aus Tab zwei', 'tab 2 writes B2');

  // Tab 2 closes — tab 1 gets the app back by itself.
  await tab2.close();
  await inChat(tab1, name, 'tab 1 after tab 2 closed');
  await expect(tab1.getByText('B2 aus Tab zwei').first(), 'tab 1 reads what tab 2 wrote').toBeVisible();
  await write(tab1, 'B3 aus Tab eins', 'tab 1 writes B3');
  await tab1.close();

  // A fresh tab: every message stands, in order.
  const tab3 = await ctx.newPage();
  await tab3.goto('/');
  await inChat(tab3, name, 'fresh tab 3');
  for (const t of ['B1 aus Tab eins', 'B2 aus Tab zwei', 'B3 aus Tab eins']) {
    await expect(tab3.getByText(t).first(), `${t} survived`).toBeVisible();
  }
  // The chat's own column, not the whole page: since 4873m (45bccdb3f) the
  // chat list stands beside the open chat and previews the last message (B3)
  // before the thread. The column is the composer's nearest ancestor that
  // holds B1 (the list never shows it).
  const order = await composerOf(tab3).evaluate((composer) => {
    let col: HTMLElement | null = composer as HTMLElement;
    while (col && !col.innerText.includes('B1 aus Tab eins')) col = col.parentElement;
    const txt = col?.innerText ?? '';
    return ['B1 aus Tab eins', 'B2 aus Tab zwei', 'B3 aus Tab eins'].map((t) => txt.indexOf(t));
  });
  expect(order[0], 'B1 stands in the chat column').toBeGreaterThanOrEqual(0);
  expect(order[0]).toBeLessThan(order[1]);
  expect(order[1]).toBeLessThan(order[2]);
  await ctx.close();
});
