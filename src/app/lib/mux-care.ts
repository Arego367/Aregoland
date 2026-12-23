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
 *
 * It is the ONLY way `signaling-mux.ts` reaches the core: the browser extension
 * runs the mux without a core and stands in for this file
 * (`extension/src/stand-ins/mux-care.ts`), so a function added here fails the
 * extension's build until it is there too (6785: the gates of 5984g were asked
 * past the stand-in, and no extension built since then opened its line).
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

/** One room as an occasion finds it. */
export interface MuxOccasionRoom { room: string; joined: boolean; pending: boolean; signingAt: number | null; reason: string | null; mayJoin: boolean }

/** 1902: the follow-up's steps after a `full`. */
export function muxFullRetryDelays(): number[] {
  return lineAsk<{ fullRetryDelaysMs: number[] }>({ q: 'muxNames' }).fullRetryDelaysMs;
}

/** The next reconnect: the count after it and its delay. */
export function muxReconnect(s: { attempts: number; random: number }): { attempts: number; delayMs: number } {
  return lineAsk({ q: 'muxReconnect', ...s });
}

/** How long a `join` waits for its answer. */
export function muxJoinWait(s: { attempts: number; random: number }): number {
  return lineAsk({ q: 'muxJoinWait', ...s });
}

/** 1902: the next follow-up after a passing refusal, `null` past the last step. */
export function muxFullRetry(s: { attempts: number; delays: number[]; random: number }): { attempts: number; delayMs: number } | null {
  return lineAsk({ q: 'muxFullRetry', ...s });
}

/** What a refusal does: its reason, the one new signature, kept, followed up. */
export function muxRejected(s: { reason: string | null; room: boolean; registered: boolean; reproved: boolean }): { reason: string; reprove: boolean; keep: boolean; followUp: boolean } {
  return lineAsk({ q: 'muxRejected', ...s });
}

/** 1902: does a room refused for a passing reason join again on an occasion? */
export function muxRetryRejected(s: { destroyed: boolean; registered: boolean; joined: boolean; reason: string | null; pending: boolean; retrying: boolean; lineOpen: boolean }): boolean {
  return lineAsk({ q: 'muxRetryRejected', ...s });
}

/** 3536e: the rooms that join again on an occasion, each with its line for the log. */
export function muxUnproven(s: { destroyed: boolean; lineOpen: boolean; now: number; occasion: string; rooms: MuxOccasionRoom[] }): Array<{ room: string; reprove: boolean; ev: string; detail: string }> {
  return lineAsk({ q: 'muxUnproven', ...s });
}

/** 3536t: what an occasion found not standing, `null` when all stands. */
export function muxOccasionNote(s: {
  occasion: string; suspended: boolean; readyState: ReadyState; reconnectPlanned: boolean; rooms: Array<{ joined: boolean; reason: string | null }>;
  pending: number; signing: number; lock: { state: string; asked: boolean } | null; listening: boolean;
}): string | null {
  return lineAsk({ q: 'muxOccasionNote', ...s });
}

/** Where a room's `join` stands, in words for the log. */
export function muxJoinState(s: { joined: boolean; reason: string | null; pending: boolean; registered: boolean }): string {
  return lineAsk({ q: 'muxJoinState', ...s });
}

/** Whom a frame goes to: the named room, the only one, or none. */
export function muxRoute(s: { room: string | null; count: number }): 'name' | 'only' | 'none' {
  return lineAsk({ q: 'muxRoute', ...s });
}
