/**
 * How often a waiting entry knocks while it waits (2042, 2148b).
 *
 * The door answers two questions for every row: what happens when the other
 * side is offline, and when the trying ends. The third question for the same
 * row is how often the entry is sent again in between. Until 2148b only the
 * text and file queues had an answer (2042a); the door kinds (task, list,
 * calendar, the circle kinds) resent on every wave, and a line that takes the
 * bytes without ever acknowledging was knocked at the pace of the waves.
 *
 * WHY A MODULE OF ITS OWN. The spacing is read by the resend door
 * (`delivery-resend.ts`), by the door itself (`delivery-pipeline.ts`, which
 * records the first send) and by the packet throttle in `contact-delivery.ts`.
 * The last imports the door, so the formula cannot live in either of them
 * without a cycle. This file imports no values at all.
 *
 * WHAT IT DOES NOT CHANGE: whether an entry waits, and when the trying ends.
 * The entry stays lying until a receipt clears it or the cap of its row ends
 * the trying (**S2**, **P16**). Only how often it is sent in between changes.
 */

import type { DeliveryKind } from "@/app/lib/delivery-pipeline";

/** The plain throttle: the receipt of the last send may still be on its way. */
export const RESEND_THROTTLE_MS = 15_000;

/**
 * 2042: the ceiling of the spacing between two resends of the same entry.
 * Five minutes: long enough that a peer which keeps taking the bytes without
 * acknowledging stops costing a wake and a transfer every 20 s, short enough
 * that the eight unacknowledged runs of the cap (`expiry.quietAfter`) still
 * end within half an hour instead of trailing on for hours.
 */
export const RESEND_SPACING_MAX_MS = 5 * 60_000;

/**
 * 2042: how long after the last send of an entry the next resend waits.
 *
 * `unackedBefore` is the queue's own counter — how often the line has already
 * TAKEN this entry without a receipt coming back (the counter the cap hangs
 * on). At 0 it is the plain throttle: the receipt may still be on its way.
 * From there it doubles per unacknowledged run, up to
 * {@link RESEND_SPACING_MAX_MS}.
 *
 * Why it lets up and does not stop (**S2**, **P16**): the entry stays lying
 * until a receipt clears it or the cap ends the trying — the spacing only
 * decides how often it knocks meanwhile. A peer that took the bytes and still
 * did not acknowledge has either declined to file them for now (its verdict
 * is `not-yet`, and that state changes slowly: a roster arriving, a guardian
 * deciding) or froze before it got to them. Knocking again 20 s later changes
 * neither; the eight runs of the cap used to burn out in ten minutes, and now
 * they spread over about twenty — more wall time for the peer to come round,
 * fewer bytes and wakes for nothing.
 */
export function resendSpacingMs(unackedBefore = 0): number {
  const n = Number.isFinite(unackedBefore) && unackedBefore > 0 ? Math.floor(unackedBefore) : 0;
  // 2^n capped before it can overflow into nonsense.
  return Math.min(RESEND_THROTTLE_MS * 2 ** Math.min(n, 16), RESEND_SPACING_MAX_MS);
}

/**
 * When the door last sent an entry out, keyed by row, pair room and receipt
 * id. In memory: a restart may knock once more than needed, never once less.
 *
 * Only entries that wait for a receipt are recorded. One that its own send
 * success clears is gone after the send, so nothing would ever be spaced.
 */
const lastSendAt = new Map<string, number>();

/** 3362: the records of resends whose spacing had already let up. */
const letUpRecords = new Set<string>();

/** Above this many records, the ones older than the ceiling are dropped. */
const PRUNE_ABOVE = 500;

function spacingKey(kind: DeliveryKind, roomId: string, receipt: string): string {
  return `${kind}|${roomId}|${receipt}`;
}

/**
 * 4249: who hears that the door recorded a send — `(kind, roomId, dueInMs)`,
 * `dueInMs` the spacing until that entry may go again. The handlers turn it
 * into a recheck of the room (`resend-recheck.ts`): an entry whose send went
 * out over a standing line and was lost gets its resend when the spacing
 * ends, not only on the next new line, wave or wake.
 */
export type DoorSendListener = (kind: DeliveryKind, roomId: string, dueInMs: number) => void;
const doorSendListeners = new Set<DoorSendListener>();

/** 4249: hear every recorded door send; returns the unsubscribe. */
export function onDoorSendNoted(listener: DoorSendListener): () => void {
  doorSendListeners.add(listener);
  return () => { doorSendListeners.delete(listener); };
}

/**
 * The door sent this entry — record WHEN the send began. The start and not
 * the end: a file can take longer than the spacing to go out, and the next
 * resend is due from the moment the last one began, just as the packet
 * throttle counts it (`markPacketSent` is set before sending).
 */
export function noteDoorSend(
  kind: DeliveryKind,
  roomId: string,
  receipt: string | null | undefined,
  startedAt: number,
  /** 3362: the queue's counter of unacknowledged runs before this send. */
  unackedBefore = 0,
): void {
  if (!receipt) return;
  const key = spacingKey(kind, roomId, receipt);
  lastSendAt.set(key, startedAt);
  if (unackedBefore > 0) letUpRecords.add(key);
  else letUpRecords.delete(key);
  if (lastSendAt.size > PRUNE_ABOVE) {
    for (const [k, t] of lastSendAt) {
      if (startedAt - t >= RESEND_SPACING_MAX_MS) { lastSendAt.delete(k); letUpRecords.delete(k); }
    }
  }
  const dueInMs = Math.max(0, startedAt + resendSpacingMs(unackedBefore) - Date.now());
  for (const listener of doorSendListeners) {
    try { listener(kind, roomId, dueInMs); } catch { /* a listener never breaks the record */ }
  }
}

/**
 * Is it too early to send this waiting entry again?
 *
 * `unackedBefore` is the queue's counter of runs the line took without a
 * receipt, the same counter the cap reads. An entry without a receipt id is
 * never too early: nothing waits for it, so nothing repeats.
 */
export function resendNotDue(
  kind: DeliveryKind,
  roomId: string,
  receipt: string | null | undefined,
  unackedBefore: number,
  now: number = Date.now(),
): boolean {
  if (!receipt) return false;
  const k = spacingKey(kind, roomId, receipt);
  const t = lastSendAt.get(k);
  if (t === undefined) return false;
  if (now - t >= resendSpacingMs(unackedBefore)) {
    lastSendAt.delete(k);
    letUpRecords.delete(k);
    return false;
  }
  return true;
}

/** 4126: how long until {@link resendNotDue} lets this entry go again — 0 when it does now. */
export function resendDueInMs(
  kind: DeliveryKind,
  roomId: string,
  receipt: string | null | undefined,
  unackedBefore: number,
  now: number = Date.now(),
): number {
  if (!receipt) return 0;
  const t = lastSendAt.get(spacingKey(kind, roomId, receipt));
  return t === undefined ? 0 : Math.max(0, t + resendSpacingMs(unackedBefore) - now);
}

/**
 * 2943dl: the line of this pair room closed — forget the door's records of
 * sends that are still inside the plain throttle. Their bytes went into a
 * channel that is gone; the receipt they wait for cannot come over it any
 * more, so holding the next resend back for it only parks the entry until a
 * reconnect that may never come while both apps stay open. Older records keep
 * their let-up (2042): those sends had their time to be acknowledged.
 *
 * 3362: so does a fresh RESEND whose spacing had already let up — the line
 * took that entry unacknowledged before, and a line that drops every few
 * seconds would otherwise get it again on every reconnect.
 */
export function forgetFreshDoorSends(roomId: string, now: number = Date.now()): void {
  for (const [k, t] of lastSendAt) {
    if (now - t >= RESEND_THROTTLE_MS) continue;
    if (letUpRecords.has(k)) continue;
    if (k.split("|")[1] === roomId) lastSendAt.delete(k);
  }
}
