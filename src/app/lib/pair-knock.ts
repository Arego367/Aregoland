/**
 * 2826m — the answer to the server's `pair_knock` (card 4.12).
 *
 * This app opens a pair room only for a contact or a chat it keeps
 * (`BackgroundPiece` start, `backfillContactChats`). Someone it removed, or
 * never had, can sit in `<a>:<b>` and write: nothing ever reaches this device,
 * nothing is acknowledged, and on his side every message stays „in Zustellung"
 * for good. That silence is what 3404g meant to end — a stranger's message
 * under „Blockieren" is acknowledged and dropped — but the receipt never had a
 * line to travel on (P84, measured on dev).
 *
 * The server knocks when that sender's signed wake comes in and he really sits
 * in the room alone (`knockPairRoom` in server.js, attested frame). Here the
 * room is opened for a moment: the channel's own gate then decides as for any
 * packet (`p2p-manager.ts` — blocked: dropped silently; stranger under
 * `block`: acknowledged and dropped; under `allow`: the „Unbekannt" entry).
 * Nothing is stored for the knock itself, and a room opened only for it is
 * left again after {@link PAIR_KNOCK_HOLD_MS} unless it became a room this
 * device keeps anyway (a chat, a contact, a group co-member).
 */

import { isBlocked } from "@/app/auth/contacts";
import { isDeviceId } from "@/app/auth/crypto";
import { deriveRoomId } from "@/app/auth/share";
import { loadPersistedChats } from "@/app/lib/chats";
import { logDiag, shortId } from "@/app/lib/diagnostics";
import { isProvenKinship } from "@/app/lib/group-actor-proof";
import { isVouchedGroupCoMember } from "@/app/lib/menschen-group-members";
import { isUnknownSender } from "@/app/lib/menschen-unknown";

/** How long a room opened only for a knock stays open after the last knock. */
export const PAIR_KNOCK_HOLD_MS = 90_000;
/** At most this many rooms open only for knocks at once — a flood opens no more. */
export const PAIR_KNOCK_MAX_OPEN = 8;

/** The part of the P2P manager a knock needs. */
export interface PairKnockLine {
  hasConnection(roomId: string): boolean;
  ensureFreshConnection(roomId: string): void;
  connect(roomId: string): void;
  disconnect(roomId: string): void;
}

const knockOpened = new Map<string, ReturnType<typeof setTimeout>>(); // room → close timer

/** Would this device keep the room open without the knock? */
function keptAnyway(roomId: string, peer: string, me: string): boolean {
  if (loadPersistedChats().some((c) => c.roomId === roomId)) return true;
  if (!isUnknownSender(peer, me)) return true;
  return isVouchedGroupCoMember(peer, {
    isMine: (id) => isProvenKinship(id, me),
    isKnown: (id) => !isUnknownSender(id, me),
  });
}

/**
 * Answer one knock. `me` is the identity the frame came for. Returns what was
 * done — for the probe and the smoke, never for the sender.
 */
export function answerPairKnock(
  line: PairKnockLine,
  me: string,
  peer: unknown,
): "ignored" | "refreshed" | "opened" | "held" | "full" {
  if (typeof peer !== "string" || !isDeviceId(peer) || !me || peer === me) return "ignored";
  // An explicitly blocked sender stays unheard — exactly as his packets are
  // dropped before decrypting.
  if (isBlocked(peer)) return "ignored";
  const roomId = deriveRoomId(me, peer);
  const timer = knockOpened.get(roomId);
  if (timer !== undefined) {
    clearTimeout(timer);
    knockOpened.set(roomId, scheduleClose(line, roomId, peer, me));
    line.ensureFreshConnection(roomId);
    return "held";
  }
  if (line.hasConnection(roomId)) {
    line.ensureFreshConnection(roomId);
    return "refreshed";
  }
  if (keptAnyway(roomId, peer, me)) {
    line.ensureFreshConnection(roomId);
    return "refreshed";
  }
  if (knockOpened.size >= PAIR_KNOCK_MAX_OPEN) return "full";
  knockOpened.set(roomId, scheduleClose(line, roomId, peer, me));
  logDiag("connection", "pair knock — Raum kurz geöffnet", `peer=${shortId(peer)}`);
  line.connect(roomId);
  return "opened";
}

function scheduleClose(line: PairKnockLine, roomId: string, peer: string, me: string) {
  return setTimeout(() => {
    knockOpened.delete(roomId);
    // Became a room this device keeps (allowed stranger with an entry now, a
    // contact added meanwhile, a group): it stays.
    if (keptAnyway(roomId, peer, me)) return;
    line.disconnect(roomId);
  }, PAIR_KNOCK_HOLD_MS);
}

/** Test seam: forget every knock-opened room without touching the line. */
export function resetPairKnocksForTest(): void {
  for (const t of knockOpened.values()) clearTimeout(t);
  knockOpened.clear();
}
