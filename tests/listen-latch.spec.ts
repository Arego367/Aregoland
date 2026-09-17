import { test, expect, type Page } from '@playwright/test';

/**
 * The listen latch and the early-event backlog (Deckblatt 1966, card 0.35).
 *
 * WHAT IS PINNED HERE. The shared signaling line (`SignalingMux`) opens no
 * socket while the latch is armed and shut — however it is asked: `joinRoom`,
 * a second room, `wake` (the call wake-up path). It opens exactly one when the
 * latch opens, and the registered rooms are still there. Unarmed (a context
 * that never loaded `App.tsx`), the mux behaves as before. And what arrives on
 * window before the background piece listens reaches each listening site once,
 * in arrival order across types, de-duplicated, bounded — and hitting the bound
 * is reported.
 *
 * WHY WITH A FAKE SOCKET. The question is WHEN a socket is constructed, not
 * what the server answers; a real server would only add timing. The fake counts
 * constructions of the signaling line (`/ws-signal`) and never opens by itself.
 *
 * Each test gets a fresh page: the latch and the backlog are module singletons.
 */

async function blankPage(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem('aregoland_language', 'de');
    const w = window as any;
    w.__sockets = [];
    class FakeSocket {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSING = 2;
      static CLOSED = 3;
      readyState = 0;
      sent: string[] = [];
      onopen: (() => void) | null = null;
      onmessage: ((e: unknown) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;
      constructor(public url: string) {
        // Only the signaling line counts — the dev server's own HMR client opens
        // a socket of its own when a module is imported.
        if (String(url).includes('/ws-signal')) w.__sockets.push(this);
      }
      send(data: string) { this.sent.push(data); }
      close() { this.readyState = 3; }
    }
    w.WebSocket = FakeSocket;
  });
  await page.route('**/latch-blank', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }),
  );
  await page.goto('/latch-blank');
}

const handlers = `({
  onJoined: () => {}, onPeerJoined: () => {}, onPeerLeft: () => {},
  onSignal: () => {}, onRejected: () => {}, onLineOpen: () => { window.__lineOpen = (window.__lineOpen ?? 0) + 1; },
})`;

test('armed and shut: no socket for joins or wake — exactly one when the latch opens', async ({ page }) => {
  await blankPage(page);
  const result = await page.evaluate(async (h) => {
    const latch = await import('/src/app/lib/listen-latch.ts');
    const { SignalingMux } = await import('/src/app/lib/signaling-mux.ts');
    const w = window as any;
    latch.armListenLatch();
    const mux = new SignalingMux();
    mux.joinRoom('aaaa:bbbb', eval(h));
    mux.joinRoom('aaaa:cccc', eval(h));
    mux.joinRoom('aaaa:bbbb', eval(h)); // the same room again
    mux.wake(2000);
    const beforeOpen = w.__sockets.length;
    const sendWhileShut = mux.sendToRoom('aaaa:bbbb', { type: 'x' });
    latch.openListening();
    const afterOpen = w.__sockets.length;
    const socket = w.__sockets[0];
    socket.readyState = 1;
    socket.onopen?.();
    return { beforeOpen, sendWhileShut, afterOpen, rooms: mux.getRoomIds().sort(), lineOpen: w.__lineOpen ?? 0 };
  }, handlers);
  expect(result.beforeOpen).toBe(0);
  expect(result.sendWhileShut).toBe(false);
  expect(result.afterOpen).toBe(1);
  expect(result.rooms).toEqual(['aaaa:bbbb', 'aaaa:cccc']);
  expect(result.lineOpen).toBe(2); // both rooms learn that the line is open
});

test('unarmed (no App.tsx loaded): the mux opens at once, as before', async ({ page }) => {
  await blankPage(page);
  const count = await page.evaluate(async (h) => {
    const { SignalingMux } = await import('/src/app/lib/signaling-mux.ts');
    new SignalingMux().joinRoom('aaaa:bbbb', eval(h));
    return (window as any).__sockets.length;
  }, handlers);
  expect(count).toBe(1);
});

test('early events: each site gets the backlog once, in order, de-duplicated; live events are not replayed', async ({ page }) => {
  await blankPage(page);
  const r = await page.evaluate(async () => {
    const latch = await import('/src/app/lib/listen-latch.ts');
    const { listenEarly } = await import('/src/app/lib/early-events.ts');
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    latch.armListenLatch();
    const send = (id: string) => window.dispatchEvent(new CustomEvent('aregoland-send-moment', { detail: { id } }));
    send('a');
    send('a'); // same payload → kept once
    send('b');
    const got: Record<string, string[]> = { outbox1: [], outbox2: [], other: [], late: [] };
    const h1 = (e: Event) => got.outbox1.push((e as CustomEvent).detail.id);
    listenEarly(window, 'aregoland-send-moment', h1, 'outbox');
    await tick(); // the backlog is handed over after the registering effects
    send('c'); // a new task: arrives live at h1
    // The effect re-runs before the latch opens: cleanup, then a fresh handler at the same site.
    window.removeEventListener('aregoland-send-moment', h1);
    const h2 = (e: Event) => got.outbox2.push((e as CustomEvent).detail.id);
    listenEarly(window, 'aregoland-send-moment', h2, 'outbox');
    listenEarly(window, 'aregoland-send-moment', (e: Event) => got.other.push((e as CustomEvent).detail.id), 'other-site');
    await tick();
    latch.openListening();
    listenEarly(window, 'aregoland-send-moment', (e: Event) => got.late.push((e as CustomEvent).detail.id), 'after-open');
    await tick();
    return got;
  });
  expect(r.outbox1).toEqual(['a', 'b', 'c']);
  expect(r.outbox2).toEqual([]); // the same site does not get a second copy
  expect(r.other).toEqual(['a', 'b', 'c']);
  expect(r.late).toEqual([]); // after the latch opened the backlog is gone
});

test('early events: arrival order holds across types, whatever order the hook registers in (1966s)', async ({ page }) => {
  await blankPage(page);
  const order = await page.evaluate(async () => {
    const latch = await import('/src/app/lib/listen-latch.ts');
    const { listenEarly } = await import('/src/app/lib/early-events.ts');
    latch.armListenLatch();
    const fire = (type: string, id: string) => window.dispatchEvent(new CustomEvent(type, { detail: { id } }));
    // The user invites, then withdraws the invitation — both before the piece listens.
    fire('aregoland-send-task-list-invite', 'L1');
    fire('aregoland-send-task-list-invite-revoke', 'L1');
    fire('aregoland-send-task-list-invite', 'L2');
    const seen: string[] = [];
    // The outbox registers the REVOKE first, as use-calendar-sync-outbox.ts does.
    listenEarly(window, 'aregoland-send-task-list-invite-revoke', (e: Event) => seen.push(`revoke ${(e as CustomEvent).detail.id}`), 'outbox');
    listenEarly(window, 'aregoland-send-task-list-invite', (e: Event) => seen.push(`invite ${(e as CustomEvent).detail.id}`), 'outbox');
    await new Promise((resolve) => setTimeout(resolve, 0));
    return seen;
  });
  expect(order).toEqual(['invite L1', 'revoke L1', 'invite L2']);
});

test('early events: hitting the bound is reported, not silent', async ({ page }) => {
  await blankPage(page);
  const r = await page.evaluate(async () => {
    const latch = await import('/src/app/lib/listen-latch.ts');
    const early = await import('/src/app/lib/early-events.ts');
    let reported = 0;
    window.addEventListener(latch.EARLY_EVENTS_OVERFLOW_EVENT, () => { reported++; });
    latch.armListenLatch();
    for (let i = 0; i <= early.EARLY_EVENTS_LIMIT + 5; i++) {
      window.dispatchEvent(new CustomEvent('aregoland-send-poll', { detail: { i } }));
    }
    return { reported, overflowed: early.earlyEventsOverflowed() };
  });
  expect(r.overflowed).toBe(true);
  expect(r.reported).toBe(1);
});
