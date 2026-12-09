/**
 * The 1:1 call's own gates (5984h), from `call-manager.ts`: where an ICE
 * candidate goes (the own ones before the offer, the other side's before its
 * description), when the held ones are flushed, whether the direct way is
 * opened on this engine, when a call may start and an accept waits or goes,
 * and on which states the call's notes are written. The call manager reads
 * the facts (its state, its peer connection, the engine) and does what these
 * say; the connection, the timers and the media stay there. The gates are
 * the core's (card App part `callline`, `call_line.rs`); these are its
 * adapters.
 */

import { CoreCard, queryCard } from '@/app/lib/core/app-core';

const ask = <T>(q: string, a: Record<string, unknown>): T => queryCard<T>(CoreCard.App, { callline: { q, a: JSON.stringify(a) } });

/**
 * 5984k: how long the caller waits at most for a callee that accepted but is
 * still coming (666, from its first such signal) — the call machine's cap.
 */
let acceptMax: number | null = null;
export function ringAcceptMaxMs(): number {
  return (acceptMax ??= ask<number>('ringAcceptMaxMs', {}));
}

/** The call states the gates read. */
type State = string;

/** A call that runs: neither idle nor ended. */
export function callLive(state: State): boolean {
  return ask<boolean>('live', { state });
}

/**
 * 5950: an own candidate of the caller before its offer stood waits and goes
 * right behind the offer — the callee drops a candidate without a call, its
 * nonce already burnt. Else it goes now.
 */
export function iceOwn(s: { caller: boolean; offer: boolean }): 'hold' | 'send' {
  return ask<'hold' | 'send'>('iceOwn', s);
}

/**
 * 538: the other side's candidate is held while the connection or its remote
 * description is missing (the caller's comes only with the answer), else
 * added.
 */
export function iceTheirs(s: { pc: boolean; remote: boolean }): 'hold' | 'add' {
  return ask<'hold' | 'add'>('iceTheirs', s);
}

/** 538: the held candidates go once a connection stands and some are held. */
export function iceFlush(s: { pc: boolean; held: number }): boolean {
  return ask<boolean>('iceFlush', s);
}

/**
 * 5479: opening a relay-only line to all candidate types — on WebKitGTK
 * (GStreamer webrtcbin) `setConfiguration` rebuilds the running line, so the
 * line stays on the relay there.
 */
export function directPin(s: { gtk: boolean }): 'stay' | 'open' {
  return ask<'stay' | 'open'>('directPin', s);
}

/** 739ae: a call starts only from idle. */
export function startGo(state: State): boolean {
  return ask<boolean>('startGo', { state });
}

/** An accept before the connection is built waits for it (bounded by the ring time). */
export function acceptWait(s: { state: State; pc: boolean; ready: boolean }): boolean {
  return ask<boolean>('acceptWait', s);
}

/** An accept goes only on an incoming call with its connection. */
export function acceptGo(s: { state: State; pc: boolean }): boolean {
  return ask<boolean>('acceptGo', s);
}

/**
 * The call's notes, each on its own states: `ring` — the ring time ran out
 * while it rang; `connect` — the connect time ran out while connecting;
 * `restartOffer` — an ICE restart offer with no running call (`restart` the
 * offer's mark, `pc` a connection); `hangupHeard` — the other side's hangup
 * on a call not idle; `hangupSent` — an own hangup on a live call; `reject`
 * — an incoming call declined; `dropped` — the media dropped on a live call
 * whose reconnect time does not run yet.
 */
export function callNote(s: { what: string; state: State; restart?: boolean; pc?: boolean; reconnecting?: boolean }): boolean {
  return ask<boolean>('note', s);
}
