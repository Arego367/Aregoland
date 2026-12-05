/**
 * 5932: a Haus message from somebody this device does not know as a member YET.
 *
 * THE FAULT. A member who had just joined sent „Krank"; the founder's device
 * did not have him in its member list yet (the roster reaches it a moment
 * later), refused the report as „no member" — and receipted it. The sender's
 * queue cleared on that receipt, the report never came again, and the board
 * stayed „0 abwesend" while the sender had been told it went (card 6.11, P16).
 * A second report, sent once the roster stood, arrived.
 *
 * THE ANSWER, TWO HALVES.
 *  - The receiving branch answers `not-yet` instead of a receipt
 *    ({@link MEMBER_NOT_YET_WHY}): the sender keeps the message and sends it
 *    again at the next meeting (bounded by the queue's deadline).
 *  - And it holds the message here, in memory, and runs it again as soon as
 *    the Haus record changes and names the sender as a member — so the report
 *    lands within moments of the roster, not only at the next reconnect. Lost
 *    at a restart, which the sender's retry covers.
 *
 * Booking (`booking-sync.ts`) and absence (`absence-sync.ts`) use it; any
 * founder-authoritative Haus relay that checks membership belongs here.
 */

import { loadSpaces, isSpaceMemberDevice } from "@/app/lib/spaces-domain";
import { subscribeSpacesChanged } from "@/app/lib/spaces-events";

/** The `not-yet` sentence of a branch that waits for the sender's membership. */
export const MEMBER_NOT_YET_WHY =
  "Der Absender steht in der Mitglieder-Liste dieses Hauses auf diesem Gerät (noch) nicht — ein frisch beigetretenes Mitglied, dessen Eintrag gleich nachkommt. Darum keine Quittung: die Nachricht soll wiederkommen; bis dahin wartet sie hier und läuft erneut, sobald die Liste ihn nennt (5932).";

type Waiting = { spaceId: string; memberId: string; at: number; replay: () => Promise<unknown> };

/** At most this many held messages; the oldest goes first. */
export const MEMBER_WAIT_CAP = 64;
/** A held message older than this is let go — the sender's retry carries it. */
export const MEMBER_WAIT_MS = 30 * 60_000;

const waiting = new Map<string, Waiting>();
let unsubscribe: (() => void) | null = null;

/** Is `memberId` a member of `spaceId` in this device's Haus record? */
export function isKnownHouseMember(spaceId: string, memberId: string | null | undefined): boolean {
  if (!memberId) return false;
  const space = loadSpaces().find((s) => s.id === spaceId);
  return !!space && isSpaceMemberDevice(space.members, memberId);
}

/**
 * Hold a message until `memberId` stands in `spaceId`'s member list, then run
 * `replay` once. The same `key` again replaces the held one (the fresher wins).
 */
export function waitForHouseMember(key: string, spaceId: string, memberId: string, replay: () => Promise<unknown>): void {
  waiting.delete(key);
  waiting.set(key, { spaceId, memberId, at: Date.now(), replay });
  while (waiting.size > MEMBER_WAIT_CAP) waiting.delete(waiting.keys().next().value as string);
  if (!unsubscribe) unsubscribe = subscribeSpacesChanged(() => { void recheckHouseMemberWaits(); });
}

/** Let a held message go (a withdrawal took its report back). */
export function dropHouseMemberWait(key: string): void {
  waiting.delete(key);
}

/** How many messages are held — for the smoke. */
export function houseMemberWaitCount(): number {
  return waiting.size;
}

let running: Promise<void> | null = null;

/**
 * Run every held message whose sender is now a member, in the order they came
 * (a report before its withdrawal). Called on every change of the Haus record.
 */
export function recheckHouseMemberWaits(): Promise<void> {
  if (running) return running.then(() => recheckHouseMemberWaits());
  running = (async () => {
    const now = Date.now();
    for (const [key, w] of Array.from(waiting)) {
      if (now - w.at > MEMBER_WAIT_MS) { waiting.delete(key); continue; }
      if (!isKnownHouseMember(w.spaceId, w.memberId)) continue;
      if (waiting.get(key) !== w) continue;
      waiting.delete(key);
      try { await w.replay(); } catch (err) { console.warn("[house-member-wait] replay failed", err); }
    }
  })().finally(() => { running = null; });
  return running;
}
