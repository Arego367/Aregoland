import { test, expect, type Page } from '@playwright/test';

/**
 * A HOUSE CHANGE CLOSES THE OPEN CHANNEL (2134, Card 6 Spaces — P16, S12).
 *
 * The finding: channel open in house A, a notification for house B tapped (a
 * new deep link on the STANDING screen), then „Chats" in house B. House A's
 * channel rendered there with a write field, judged by house B's roles, and a
 * message typed into it went to house A's room. House A's channel line lived on
 * and kept rebuilding in a house nobody was looking at (1684K).
 *
 * Every test starts in the broken state the finding names — a channel of house
 * A open and joined — and each hit stands beside a counter-probe, or the
 * non-hit proves nothing:
 *
 *   1. no new socket for house A after the change, not even when the network
 *      breaks; counter-probe: house A's meta line demonstrably dies on the
 *      change (it always did, so a rig that sees nothing dying is blind).
 *   2. house B's chats tab shows house B's channel list, never house A's
 *      channel; a send from house B's channel goes to house B's room.
 *      Counter-probe: without a change the same send goes to house A's room.
 *   3. the role half: no write field for house A's channel after a change to
 *      a house where I may write.
 *   4. beside it: the house content becoming blocked while a channel is open
 *      closes the channel and its line too.
 *
 * The WebSocket is a fake installed before any app code runs; each socket is
 * tagged with the room it joined, so the channel line (`space-chat:…`), the
 * meta line (`space-meta:…`) and everything else can be told apart.
 */

const MOUNT = '/tests/t2134-house-change.mount.ts';
const INPUT = 'input[placeholder="Nachricht schreiben..."], textarea[placeholder="Nachricht schreiben..."]';
const ROOM_A = 'space-chat:space-1:chan-1';
const ROOM_B = 'space-chat:space-2:chan-b';

interface SockInfo { id: number; rooms: string[]; closedByApp: boolean; closed: boolean; sent: string[] }

async function installFakeSocket(page: Page): Promise<void> {
  await page.addInitScript(() => {
    type Rec = { id: number; rooms: string[]; closedByApp: boolean; closed: boolean; sent: string[]; sock: FakeWS };
    const all: Rec[] = [];
    (window as unknown as { __socks: Rec[] }).__socks = all;
    class FakeWS extends EventTarget {
      static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
      CONNECTING = 0; OPEN = 1; CLOSING = 2; CLOSED = 3;
      readyState = 0;
      bufferedAmount = 0;
      url: string;
      onopen: ((ev: Event) => void) | null = null;
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onclose: ((ev: CloseEvent) => void) | null = null;
      onerror: ((ev: Event) => void) | null = null;
      rec: Rec;
      constructor(url: string) {
        super();
        this.url = url;
        this.rec = { id: all.length, rooms: [], closedByApp: false, closed: false, sent: [], sock: this };
        all.push(this.rec);
        setTimeout(() => {
          if (this.readyState !== 0) return;
          this.readyState = 1;
          const ev = new Event('open');
          this.onopen?.(ev);
          this.dispatchEvent(ev);
        }, 10);
      }
      private deliver(data: unknown): void {
        setTimeout(() => {
          if (this.readyState !== 1) return;
          const ev = new MessageEvent('message', { data: JSON.stringify(data) });
          this.onmessage?.(ev);
          this.dispatchEvent(ev);
        }, 5);
      }
      send(raw: string): void {
        this.rec.sent.push(raw);
        let msg: { type?: string; roomId?: string } = {};
        try { msg = JSON.parse(raw); } catch { return; }
        if (msg.type === 'auth') this.deliver({ type: 'auth_ok', proven: true, session_token: 'tok' });
        if (msg.type === 'join' && msg.roomId) {
          this.rec.rooms.push(msg.roomId);
          this.deliver({ type: 'joined', room: msg.roomId, peers: [] });
        }
      }
      /** Closed from outside — the network breaks. */
      drop(): void { this.finish(); }
      close(): void {
        if (this.readyState < 2) this.rec.closedByApp = true;
        this.finish();
      }
      private finish(): void {
        if (this.readyState === 3) return;
        this.readyState = 3;
        this.rec.closed = true;
        setTimeout(() => {
          const ev = new CloseEvent('close', { code: 1006 });
          this.onclose?.(ev);
          this.dispatchEvent(ev);
        }, 5);
      }
    }
    (window as unknown as { WebSocket: unknown }).WebSocket = FakeWS;
  });
}

async function sockets(page: Page): Promise<SockInfo[]> {
  return page.evaluate(() =>
    (window as unknown as { __socks: SockInfo[] }).__socks.map((s) => ({
      id: s.id, rooms: [...s.rooms], closedByApp: s.closedByApp, closed: s.closed, sent: [...s.sent],
    })),
  );
}

/** Every `space-chat-msg` frame that went out, with the room its socket joined. */
async function chatFrames(page: Page): Promise<{ room: string; text: string }[]> {
  const out: { room: string; text: string }[] = [];
  for (const s of await sockets(page)) {
    for (const raw of s.sent) {
      if (raw.includes('"space-chat-msg"')) out.push({ room: s.rooms.join(','), text: raw });
    }
  }
  return out;
}

async function mount(page: Page, layout: 'both' | 'roles', link: unknown): Promise<void> {
  await installFakeSocket(page);
  await page.goto('/');
  await page.evaluate(
    async ({ modul, layout, link }) => {
      const m = await import(modul);
      await m.mountHouses(layout, link);
    },
    { modul: MOUNT, layout, link },
  );
}

async function setDeepLink(page: Page, link: unknown): Promise<void> {
  await page.evaluate(async ({ modul, link }) => { (await import(modul)).setDeepLink(link); }, { modul: MOUNT, link });
}

/** The channel line of `room` stands: a socket that joined it and is not closed. */
async function waitJoined(page: Page, room: string): Promise<void> {
  await expect.poll(async () => (await sockets(page)).some((s) => s.rooms.includes(room) && !s.closed), { timeout: 15_000 }).toBe(true);
}

async function send(page: Page, text: string): Promise<void> {
  const input = page.locator(INPUT).last();
  await input.fill(text);
  await input.press('Enter');
}

test('counter-probe: without a house change the send goes to house A', async ({ page }) => {
  await mount(page, 'both', { spaceId: 'space-1', channelId: 'chan-1' });
  await waitJoined(page, ROOM_A);
  await send(page, 'ohne Wechsel');
  await expect.poll(async () => (await chatFrames(page)).length, { timeout: 15_000 }).toBe(1);
  expect((await chatFrames(page))[0].room).toBe(ROOM_A);
});

test('house change: house A channel and its line go, house B shows its own', async ({ page }) => {
  test.setTimeout(90_000);
  await mount(page, 'both', { spaceId: 'space-1', channelId: 'chan-1' });
  await waitJoined(page, ROOM_A);
  await waitJoined(page, 'space-meta:space-1');
  await expect(page.locator(INPUT)).toHaveCount(1);

  await setDeepLink(page, { spaceId: 'space-2', tab: 'chats' });

  // Counter-probe: house A's meta line dies on the change — the rig sees dying.
  await expect.poll(async () => (await sockets(page)).filter((s) => s.rooms.includes('space-meta:space-1') && !s.closed).length, { timeout: 10_000 }).toBe(0);
  // House A's channel line is ENDED by the app, not merely left behind.
  await expect.poll(async () => (await sockets(page)).filter((s) => s.rooms.includes(ROOM_A) && !s.closedByApp).length, { timeout: 10_000 }).toBe(0);

  // House B's channel list, not house A's channel.
  await expect(page.getByText('Nachbarschaft').first()).toBeVisible({ timeout: 10_000 });
  await expect(page.locator(INPUT)).toHaveCount(0);

  // The network breaks: every standing socket falls. Nothing may come back for
  // house A — the rebuild's first step is 3 s, so 8 s covers two of them.
  const before = (await sockets(page)).length;
  await page.evaluate(() => {
    const socks = (window as unknown as { __socks: { rooms: string[]; sock: { drop: () => void } }[] }).__socks;
    for (const s of socks) if (s.rooms.some((r) => r.startsWith('space-'))) s.sock.drop();
  });
  await page.waitForTimeout(8_000);
  const after = (await sockets(page)).slice(before);
  expect(after.filter((s) => s.rooms.some((r) => r.startsWith('space-chat:space-1')))).toHaveLength(0);
  expect(after.filter((s) => s.rooms.includes('space-meta:space-1'))).toHaveLength(0);

  // Open house B's own channel and send: it goes to house B's room.
  await page.getByText('Nachbarschaft').first().click();
  await waitJoined(page, ROOM_B);
  await send(page, 'im Nachbarhaus');
  await expect.poll(async () => (await chatFrames(page)).length, { timeout: 15_000 }).toBe(1);
  expect((await chatFrames(page))[0].room).toBe(ROOM_B);
});

test('role half: no write field for house A channel after a change to house B', async ({ page }) => {
  await mount(page, 'roles', { spaceId: 'space-1', channelId: 'chan-1' });
  await waitJoined(page, ROOM_A);
  // Counter-probe: in house A I may not write — no field, the lock sentence stands.
  await expect(page.getByText('Nur Lesen — du hast keinen Schreibzugriff')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator(INPUT)).toHaveCount(0);

  await setDeepLink(page, { spaceId: 'space-2', tab: 'chats' });
  await expect(page.getByText('Nachbarschaft').first()).toBeVisible({ timeout: 10_000 });
  // Held for a moment: a field that appears late is still a field.
  await page.waitForTimeout(1_000);
  await expect(page.locator(INPUT)).toHaveCount(0);
  expect(await chatFrames(page)).toHaveLength(0);
});

test('beside it: house content blocked while a channel is open closes it', async ({ page }) => {
  await mount(page, 'both', { spaceId: 'space-1', channelId: 'chan-1' });
  await waitJoined(page, ROOM_A);
  await page.evaluate(async ({ modul }) => { (await import(modul)).markDeadAndRedraw('space-1'); }, { modul: MOUNT });
  await expect.poll(async () => (await sockets(page)).filter((s) => s.rooms.includes(ROOM_A) && !s.closedByApp).length, { timeout: 10_000 }).toBe(0);
  const before = (await sockets(page)).length;
  await page.waitForTimeout(5_000);
  expect((await sockets(page)).slice(before).filter((s) => s.rooms.includes(ROOM_A))).toHaveLength(0);
});
