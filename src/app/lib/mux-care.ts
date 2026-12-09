/**
 * The shared signaling line's own gates (5984g): when a wake probes or boots,
 * when a boot opens a socket or waits (listen latch, Web Lock), which events
 * reset the reconnect count, when a suspended line resumes, when the Web
 * Lock is asked, given back or a grant is stale, when a drop plans a
 * reconnect, when the probe goes out and when a hanging connect is dropped.
 * `SignalingMux` (`signaling-mux.ts`) reads the facts — its socket's
 * readyState, its fields, the page — and does what these say; the sockets,
 * locks, page events and timers stay there. The gates are the core's (card
 * App part `line`, `mux*` questions, `line_mux.rs`); these are its adapters.
 */

import { lineAsk } from '@/app/lib/core/line-core';

/** WebSocket's readyState as the gates read it: 0 connecting, 1 open; none, closing or closed is shut. */
type ReadyState = number | null;

/**
 * 3630g: `wake` — probe an open line, leave a connecting one, boot a shut
 * one at once (past the backoff, the count kept). Nothing on a destroyed mux
 * or one without rooms.
 */
export function muxWake(s: { destroyed: boolean; rooms: number; readyState: ReadyState }): 'none' | 'probe' | 'boot' {
  return lineAsk({ q: 'muxWake', ...s });
}

/** 3630g: `ensureLine` — boot only a shut line for which no reconnect is planned. */
export function muxEnsure(s: { destroyed: boolean; readyState: ReadyState; planned: boolean }): boolean {
  return lineAsk({ q: 'muxEnsure', ...s });
}

/**
 * 1966/1902/3536t: what a `boot` does — nothing on a destroyed, suspended or
 * roomless mux; wait for the listen latch; ask the Web Lock when one is used
 * and not held; else open a socket.
 */
export function muxBoot(s: { destroyed: boolean; suspended: boolean; rooms: number; listening: boolean; lock: boolean; held: boolean }): 'stop' | 'latch' | 'askLock' | 'open' {
  return lineAsk({ q: 'muxBoot', ...s });
}

/**
 * 654/3630g: which events set the reconnect count back to 0 — the server's
 * `joined`, a closed line (`closeLine`) and a zombie torn down
 * (`killAndReconnect`). Not a socket's `open` (it comes before the server's
 * decision) and not a `wake` (the fast ladder would start over while the
 * network stays away).
 */
export function muxResets(at: string): boolean {
  return lineAsk({ q: 'muxResets', at });
}

/**
 * 3382bu/3536t: does a suspended line resume? On an occasion when the page
 * is visible (or there is no document), on `pageshow` when the browser kept
 * the page.
 */
export function muxResume(s: { suspended: boolean; why: 'occasion' | 'pageshow'; visible?: boolean; persisted?: boolean }): boolean {
  return lineAsk({ q: 'muxResume', ...s });
}

/** 1902: is the Web Lock asked now? Once, by a living, unsuspended mux that uses one. */
export function muxAskLock(s: { destroyed: boolean; suspended: boolean; asked: boolean; lock: boolean }): boolean {
  return lineAsk({ q: 'muxAskLock', ...s });
}

/** 2943 (G LOW 9): is the Web Lock given back? Only when no room is left. */
export function muxDropLock(s: { destroyed: boolean; lock: boolean; rooms: number }): boolean {
  return lineAsk({ q: 'muxDropLock', ...s });
}

/** 2943 (G LOW 9): a grant or loss of an older request than the current one is stale. */
export function muxStale(s: { hold?: number; current: number }): boolean {
  return lineAsk({ q: 'muxStale', ...s });
}

/** 740: does a drop plan a reconnect? On a living mux with rooms. */
export function muxReconnectGate(s: { destroyed: boolean; rooms: number }): boolean {
  return lineAsk({ q: 'muxReconnectGate', ...s });
}

/** 455/654: does the probe go out? On an open line of a living mux with no pong awaited. */
export function muxProbe(s: { destroyed: boolean; readyState: ReadyState; pongPending: boolean }): boolean {
  return lineAsk({ q: 'muxProbe', ...s });
}

/** 2943 (G MED 2): is a connect dropped at its timeout? Only the line's own socket that still connects. */
export function muxConnectDrop(s: { destroyed: boolean; same: boolean; readyState: ReadyState }): boolean {
  return lineAsk({ q: 'muxConnectDrop', ...s });
}
