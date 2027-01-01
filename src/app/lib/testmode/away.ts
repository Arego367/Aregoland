/**
 * 6525f (card 6.73, P185) — a test device steps off the server for a while.
 *
 * The member-away check (`house.member-away`) needs a member device and the
 * founder's device to be really away: the server hands a member's ask for the
 * house to the house's node only while no founder device holds a line
 * (signaling-server `node_sync_request`). A test device cannot be switched
 * off by hand unattended, so the test app steps off itself: every WebSocket
 * the page holds is closed (the inbox line, the identity lines, the house
 * lines, the call lines — whatever the app opened), and every new one the
 * app's reconnects try in that window goes to a dead address and fails at
 * once. When the window ends, the app's own reconnects find the server again.
 *
 * Only in the test app's bundle (installed by test-start.ts) and only on a
 * test text's order; nothing of it runs in the store bundle or for a person.
 * WebRTC connections already standing are not cut — the check reads what the
 * node handed, never what came another way.
 *
 * 7218: nor is anything fetched from the relay mailbox in that window: a wake-up
 * still reaches the page, and a closed app would take no parcel either.
 *
 * 6932: while away, the device says so to the test server (over HTTP, which
 * stays open) — every other device's scenario that asked it in that window
 * waits for nothing: 24.12. the founder was off for `house.member-join-away`,
 * and `house.transport` on kind2 and safari-mac and `house.absence-sick-consent`
 * on freund went red over it (partner-away.ts puts such a red off).
 */

/** Where a socket opened while away goes: refused at once, no mixed content. */
const DEAD_ADDRESS = 'wss://127.0.0.1:9/away';

const RELAY_HOST = 'relay.aregoland.eu';

let installed = false;
let awayUntil = 0;
/** How often an absence is said again: a dev deploy restarts the test server, which holds it in memory. */
const SAY_AGAIN_MS = 60_000;
let saying: { since: number; peer: string | null; timer: ReturnType<typeof setInterval> } | null = null;

function sayAway(ms: number, since: number, peer: string | null): void {
  void import('@/app/lib/testmode/roles-api').then((m) => m.sayAwayOnServer(ms, Date.now() - since, peer)).catch(() => {});
}
const live = new Set<WebSocket>();

/** Before the app opens its first socket: every socket the page opens is known here. */
export function installAwaySwitch(): void {
  if (installed || typeof window === 'undefined' || typeof window.WebSocket !== 'function') return;
  installed = true;
  const Native = window.WebSocket;
  class AwayAware extends Native {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(Date.now() < awayUntil ? DEAD_ADDRESS : url, protocols);
      live.add(this);
      this.addEventListener('close', () => live.delete(this));
    }
  }
  window.WebSocket = AwayAware as typeof WebSocket;
  const nativeFetch = window.fetch;
  window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (Date.now() < awayUntil && url.includes(RELAY_HOST)) return Promise.reject(new TypeError('test away'));
    return nativeFetch.call(window, input, init);
  };
}

/**
 * Steps off for `ms`: every socket closes now, none opens until the time is up.
 * Returns how many were closed. `peer` is the device whose scenario ordered it:
 * for that one the absence is part of the check and excuses no red.
 */
export function stepAway(ms: number, peer: string | null = null): number {
  awayUntil = Date.now() + ms;
  if (saying) clearInterval(saying.timer);
  const since = Date.now();
  saying = { since, peer, timer: setInterval(() => { if (isAway()) sayAway(awayUntil - Date.now(), since, peer); }, SAY_AGAIN_MS) };
  sayAway(ms, since, peer);
  let closed = 0;
  for (const ws of [...live]) {
    if (ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) continue;
    try { ws.close(4000, 'test away'); closed++; } catch { /* already gone */ }
  }
  return closed;
}

/** Ends the window early (the app's reconnects may open sockets again). */
export function comeBack(): void {
  awayUntil = 0;
  if (!saying) return;
  clearInterval(saying.timer);
  sayAway(0, saying.since, saying.peer);
  saying = null;
}

let halfRuns = false;

/**
 * 7095: only one partner half that steps off runs at a time. A member whose
 * step went red asks again after half a minute, while the first half still
 * holds this device off the server: the second one then waited for a node line
 * nobody could open („der Knoten antwortete 45 s nicht auf den Eintritt …“,
 * a red of its own that hid the first), and the first one's end would have
 * brought the second one's absence to an early end. True: the turn is yours
 * until {@link giveAwayTurn}.
 */
export function takeAwayTurn(): boolean {
  if (halfRuns) return false;
  halfRuns = true;
  return true;
}

export function giveAwayTurn(): void {
  halfRuns = false;
}

/** Is this device away right now? */
export function isAway(now = Date.now()): boolean {
  return now < awayUntil;
}

/** Whether the switch stands (only then can this device step off). */
export function awaySwitchInstalled(): boolean {
  return installed;
}
