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
 */

/** Where a socket opened while away goes: refused at once, no mixed content. */
const DEAD_ADDRESS = 'wss://127.0.0.1:9/away';

let installed = false;
let awayUntil = 0;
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
}

/** Steps off for `ms`: every socket closes now, none opens until the time is up. Returns how many were closed. */
export function stepAway(ms: number): number {
  awayUntil = Date.now() + ms;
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
}

/** Is this device away right now? */
export function isAway(now = Date.now()): boolean {
  return now < awayUntil;
}

/** Whether the switch stands (only then can this device step off). */
export function awaySwitchInstalled(): boolean {
  return installed;
}
