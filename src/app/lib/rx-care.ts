/**
 * The live line's receive care (5984f): the Olm twin-frame dedupe, the wait
 * for the identity store, the session-lookup cache, when the introduction
 * goes again, the frame handler's entry gate and its branch order, and their
 * numbers. The P2P manager reads the facts (is the frame's mark known, did a
 * store come, when did the last lookup miss, which reader took the frame)
 * and runs what these rules say; the Olm calls, the timers and the handlers
 * themselves stay there. The rules are the core's (card App part `idframe`,
 * `id_frame.rs`); these are its adapters.
 */

import { CoreCard, queryCard } from '@/app/lib/core/app-core';

const ask = <T>(q: string, a: Record<string, unknown>): T => queryCard<T>(CoreCard.App, { idframe: { q, a: JSON.stringify(a) } });

/** 5984f: the receive side's numbers. */
export interface RxNumbers {
  /** 1852: how long an Olm frame that came before the identity store waits for it. */
  storeWaitMs: number;
  /** 2943 (G MED 1): upper bound for one frame handler before the next frame is taken. */
  rxStepMaxMs: number;
  /** 5464c: Olm frames' marks kept per line to know a twin (a handshake's ICE candidates twice over). */
  olmOpenedKept: number;
  /** Call quick start: a session lookup that found nothing is not asked again this soon. */
  sessionMissMs: number;
}

let numbersKnown: RxNumbers | null = null;

export function rxNumbers(): RxNumbers {
  return (numbersKnown ??= ask<RxNumbers>('rxNumbers', {}));
}

/**
 * 5464c: is this Olm frame the twin of one the line opened already? Before
 * the decryption a known mark is a twin; after a failed one only when no
 * session opened it — the first copy took its message key meanwhile.
 */
export function olmTwin(s: { seen: boolean; failed?: string }): boolean {
  return ask<boolean>('olmTwin', s);
}

/** 5464c: how many of the oldest marks go once the newest is kept. */
export function olmMarksDrop(kept: number): number {
  return ask<number>('olmMarks', { kept });
}

/**
 * 1852: does an Olm frame wait for the identity store? Only on a line of the
 * page's own identity while no store stands; a further identity waits on
 * its own side.
 */
export function storeWait(s: { own: boolean; store: boolean }): boolean {
  return ask<boolean>('storeWait', s);
}

/**
 * Call quick start: is the store asked for the line's session? Not when one
 * stands or no store is there, and not again soon after a lookup that found
 * nothing (`missAgoMs`, absent when none missed).
 */
export function sessionLookup(s: { session: boolean; store: boolean; missAgoMs?: number }): boolean {
  return ask<boolean>('sessionLookup', s);
}

/**
 * When the introduction goes once more: `open` — an open channel still on
 * the unchecked line (a wake, a store that came late; 502a); `name` — the
 * name owed since an introduction over ECDH, once the line is Olm (3207).
 */
export function idAgain(s: { why: 'open' | 'name'; channelOpen?: boolean; session: boolean; nameOwed?: boolean }): boolean {
  return ask<boolean>('idAgain', s);
}

/** 1146b/2943: is a frame taken at all? Not on a torn-down line, nor without a key unless it came opened. */
export function rxEnter(s: { destroyed: boolean; opened: boolean; key: boolean; session: boolean }): boolean {
  return ask<boolean>('rxEnter', s);
}

/**
 * 4931aa/ae/ad: which reader's branch takes the frame, in this order — the
 * uniform packets, the rest frames, the signals — else its type's own.
 */
export function rxBranch(s: { packet: boolean; rest: boolean; signal: boolean }): 'packet' | 'rest' | 'signal' | 'type' {
  return ask<'packet' | 'rest' | 'signal' | 'type'>('rxBranch', s);
}
