/**
 * The Nest hand-off's rules (5984e, card 0 part `sendtable`): when a send of
 * the live line finds no ready line, which Nest takes the packet and in which
 * form. The P2P manager reads the facts (is it a pair room, does the contact
 * have a Nest and a line to it, do I have one, did the frames fit) and runs
 * the steps in the order given here; sealing, the mail route, the carry and
 * the body's upload stay there. The rules themselves are the core's (card App
 * part `sendtable`); these are its adapters.
 */

import { CoreCard, queryCard } from '@/app/lib/core/app-core';

const ask = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.App, { sendtable: q });

/** 5984e: the hand-off's numbers. */
export interface NestNumbers {
  /** 4220bo: the largest medium handed to a Nest (raw bytes; sealed ~16/9 of it, under the server's frame cap). */
  mediaMaxBytes: number;
  /** 4354f: when the carried body could not go up at once (the order not parked yet), one more try after this. */
  bodyRetryMs: number;
}

let numbersKnown: NestNumbers | null = null;

export function nestNumbers(): NestNumbers {
  return (numbersKnown ??= ask<NestNumbers>({ q: 'nestNumbers' }));
}

/** 4220bo: does a medium of this many raw bytes go to a Nest? A larger one waits for the recipient's own devices. */
export function nestFits(bytes: number): boolean {
  return ask<boolean>({ q: 'nestFits', bytes: Number.isFinite(bytes) ? bytes : String(bytes) });
}

/**
 * 4220az/4220bo: may this send be handed to a Nest at all? Only on a pair
 * room `a:b`; a packet of several frames only with something its receipt
 * clears (`receipts` = message ids + door ids; absent for a one-frame packet).
 */
export function nestMayHand(roomId: string, receipts?: number): boolean {
  return ask<boolean>({ q: 'nestMayHand', room: roomId, receipts });
}

/** 4352d: are the frames read at all? Not when neither side has a Nest. */
export function nestReadFrames(s: { theirNest: boolean; myNest: boolean }): boolean {
  return ask<boolean>({ q: 'nestRead', theirNest: s.theirNest, myNest: s.myNest });
}

/**
 * The steps of a hand-off of several frames, in order:
 * * `theirFrames` — the frames as one mail to the contact's Nest (4220bo);
 * * `myFrames` — the frames as the carry of the waiting order, so MY Nest
 *   hands them on (4352d); `myFramesElseBody` — and when they are too large
 *   inline, the body carry instead (4354f);
 * * `theirBody` — too large for one mail: head + body over the contact line
 *   to their Nest, any size (4353d);
 * * `myBody` — my Nest carries it as one body packet (4354f).
 */
export function nestSteps(s: { theirNest: boolean; myNest: boolean; framesFit: boolean; bodyForm: boolean; theirLine: boolean }): string[] {
  return ask<string[]>({ q: 'nestSteps', theirNest: s.theirNest, myNest: s.myNest, framesFit: s.framesFit, bodyForm: s.bodyForm, theirLine: s.theirLine });
}
