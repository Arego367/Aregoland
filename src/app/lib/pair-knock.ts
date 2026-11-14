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
 *
 * 4454f: which room a knock is about, whether the room is kept anyway and
 * what one knock does are the core's (card 0 part `delivery`, `knockRoom` /
 * `knockKept` / `knockVerdict`, card 0 0.134.8). Here the block, the chats,
 * the sender and the group readings are taken, the line is driven and the
 * hold's timers run.
 */

import { isBlocked } from "@/app/auth/contacts";
import { loadPersistedChats } from "@/app/lib/chats";
import { logDiag, shortId } from "@/app/lib/diagnostics";
import { isProvenKinship } from "@/app/lib/group-actor-proof";
import { isVouchedGroupCoMember } from "@/app/lib/menschen-group-members";
import { isUnknownSender } from "@/app/lib/menschen-unknown";
import { deliveryAsk } from "@/app/lib/core/delivery-core";

/** How long a room opened only for a knock stays open after the last knock — the core's number, named here for callers. */
export const PAIR_KNOCK_HOLD_MS = 90_000;
/** At most this many rooms open only for knocks at once — a flood opens no more (the core's number). */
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
  return deliveryAsk<boolean>({
    q: "knockKept",
    chatRoom: loadPersistedChats().some((c) => c.roomId === roomId),
    unknown: isUnknownSender(peer, me),
    vouched: isVouchedGroupCoMember(peer, {
      isMine: (id) => isProvenKinship(id, me),
      isKnown: (id) => !isUnknownSender(id, me),
    }),
  });
}

type KnockVerdict = "ignored" | "refreshed" | "opened" | "held" | "full";

/**
 * Answer one knock. `me` is the identity the frame came for. Returns what was
 * done — for the probe and the smoke, never for the sender.
 */
export function answerPairKnock(line: PairKnockLine, me: string, peer: unknown): KnockVerdict {
  const roomId = deliveryAsk<string | null>({ q: "knockRoom", me, peer: typeof peer === "string" ? peer : null });
  if (roomId === null) return "ignored";
  const sender = peer as string;
  const timer = knockOpened.get(roomId);
  // An explicitly blocked sender stays unheard — exactly as his packets are
  // dropped before decrypting.
  const verdict = deliveryAsk<KnockVerdict>({
    q: "knockVerdict",
    blocked: isBlocked(sender),
    held: timer !== undefined,
    connected: line.hasConnection(roomId),
    kept: keptAnyway(roomId, sender, me),
    open: knockOpened.size,
  });
  switch (verdict) {
    case "held":
      clearTimeout(timer);
      knockOpened.set(roomId, scheduleClose(line, roomId, sender, me));
      line.ensureFreshConnection(roomId);
      break;
    case "refreshed":
      line.ensureFreshConnection(roomId);
      break;
    case "opened":
      knockOpened.set(roomId, scheduleClose(line, roomId, sender, me));
      logDiag("connection", "pair knock — Raum kurz geöffnet", `peer=${shortId(sender)}`);
      line.connect(roomId);
      break;
  }
  return verdict;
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
