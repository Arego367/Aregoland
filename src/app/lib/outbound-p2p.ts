/**
 * What happens to every p2p send when the other side is offline, and when its
 * trying ends — one row per key of the pair line (2148i, slice S1 of 2148h).
 *
 * THE HOLD. {@link OUTBOUND_P2P} is a `Record` over {@link OutboundKey}, and the
 * send primitive of the `P2PManager` takes nothing else. A new tag at the
 * primitive has to join the union, and then this table demands its row: a
 * send way without an answer does not compile. This is the same hold
 * `DELIVERY_RULES` has — the Record, not a check run and not prose.
 *
 * THREE FORMS, and each is a full answer (2148h §4):
 *
 *  - `{ row }` — the send is a kind of the delivery door; its row in
 *    `DELIVERY_RULES` answers both questions (`offline`, `expiry`).
 *  - `{ waits: "never", why }` — nothing waits, and the reason says why that
 *    is the right answer. A call signal older than its call is useless.
 *  - `{ waits: "own-queue", queue, ends, why }` — a queue outside the door that
 *    names itself, and when its trying ends.
 *
 * WHERE NO END WAS FOUND, THE ROW SAYS SO. For some queues nobody has found an
 * end of trying yet (1885i group B). Any `ExpiryRule` there would be a lie
 * (**A17**), so `ends` has one more form: {@link EndNotFound}, which names the
 * cover sheet that is finding it. The cover sheet is a literal type: when it
 * closes, removing the literal makes the compiler list every row still open.
 *
 * WHAT THIS LEVEL DOES NOT DO. It makes the answer exist; it does not make a
 * send follow it. That a send cannot skip its queue is Level 2 (2148h §6.6).
 */

import type { DeliveryKind, ExpiryRule } from "@/app/lib/delivery-pipeline";
import { deliveryAsk } from "@/app/lib/core/delivery-core";
import type { OutboundKey } from "@/app/lib/wire-tags";

/** The cover sheets that are finding the missing ends. */
export type OpenEndCoverSheet = "2150";

/** No end of trying has been found for this queue yet — stated, not invented. */
export interface EndNotFound {
  ends: "not-found";
  /** The cover sheet that is finding it. */
  openAt: OpenEndCoverSheet;
  why: string;
}

export type OutboundRule =
  /** A kind of the delivery door: its row answers both questions. */
  | { row: DeliveryKind }
  /** Nothing waits — and why that is the answer. */
  | { waits: "never"; why: string }
  /** A queue of its own, outside the door. */
  | { waits: "own-queue"; queue: string; ends: ExpiryRule | EndNotFound; why: string };

/** Why a control frame of the delivery handshake never waits — one reason for six rows. */
const HANDSHAKE_WHY =
  "A question or answer about the other side's queue, not a delivery. Lost, it is asked again by the queue that needs it on its next run.";

/** Why the queues of 1885i group B carry no end — one reason for their rows. */
const NO_END_FOUND_WHY =
  "The entry waits in its queue and is resent on the next connect. No deadline and no cap were found for this queue (1885i, group B); 2150 is finding out.";

/** Why the restore and resync orders end after their deadline, not after a cap. */

const OUTBOUND_WHY: Record<OutboundKey, RuleWhy> = {
  // ── Kinds of the delivery door ──────────────────────────────────────────
  "untagged:message": {},
  "untagged:group-message": {},
  file: {},
  "file:group": {},
  "file:house": {}, // 7197: a picture, voice message or file of a house chat
  calendar_invite: {},
  calendar_invite_cancel: {},
  task_invite: {},
  task_invite_revoke: {},
  task_list_invite: {},
  task_list_invite_revoke: {},
  group_event: {},
  moment_start: {},
  moment_chunk: {},
  moment_revoke: {},
  moment_react: {},
  moment_comment: {},
  // 1490af: the receiver's two control frames around a moment medium it did not take in.
  moment_media_hold: {
    why: "An answer to a moment head on the same line, like a receipt: it stops the chunks of that one transfer. Lost, the sender sends them to the end and the receiver drops them — nothing is missing, only bytes were spent.",
  },
  moment_media_request: {
    ends: {
      why: "The ask is the person's „laden“ on one moment; it is kept on the moment and asked again on each connect to the device that delivered it, and whenever no byte came for the stall time (momentMediaNumbers, 3892); the holder runs one transfer per line and moment at a time. 4220i: it names the first chunk still missing (`from`), so a transfer the line broke off goes on where it stopped; my own reachable devices are asked for the original beside it over the byte mesh (`mom:`, nest-byte-transport.ts). A clock would take the yes away from someone whose sender is just away longer.",
    },
    why: "The ask waits on the moment and goes out on the next connect to the device that has the medium.",
  },
  pinboard_post: {},
  // 2950q: the attachment queue is a circle receipt queue of the `group-area`
  // row — acknowledged once the bytes lie in the member's store.
  attachment_start: {},
  attachment_chunk: {},
  bring_list_post: {},
  food_offer_post: {},
  meal_suggestion_post: {},
  poll_post: {},
  timetable_plan: {},
  cost_item: {},
  budget_item: {},
  points_item: {},
  group_call_ring: {},
  group_call_cancel: {},
  // 5042: a running group call told to the members not in it — live only, like the ring.
  group_call_live: {},
  // The twelve with their transport at the feature (1874): the row answers
  // both questions; that the send goes through their queue is Level 2 / S4.
  task_status_update: {},
  task_list_item_status: {},
  task_invite_decline: {},
  task_approval_report: {},
  task_approval_decision: {},
  calendar_rsvp: {},
  calendar_proposal: {},
  calendar_proposal_response: {},
  event_alternative_proposal: {},
  // 4349: the chat signals, in the travelling pot (`chat-signals.ts`).
  msg_edit: {},
  msg_delete: {},
  // 7140: the same two for a message in a group, one per member.
  group_msg_edit: {},
  group_msg_delete: {},
  chat_clear: {},
  // 4349b: the history restore, in the pot too.
  history_restore_request: {},
  history_restore_chunk: {},
  calendar_resync_offer: {},
  // 4350a: a Haus's booking and absence, in the pot too.
  booking_relay: {},
  absence_relay: {},
  // 4350b: the room tasks, in the pot too.
  room_task_upsert: {},
  room_task_comment: {},
  room_task_remove: {},
  // 4350c: the shopping list, in the pot too.
  shopping_list_post: {},
  // 4350d: pocket money, in the pot too.
  pocket_money_config: {},
  pocket_money_entry: {},
  pocket_money_request: {},
  // 4350e: the family round, in the pot too.
  family_round: {},
  // 5737: the Nest invitation and its answer, in the pot too.
  nest_invite: {},
  nest_invite_answer: {},
  // 6791g: a house's points, in the pot too.
  house_points: {},
  // 7197: a post of a house chat, in the pot too.
  house_chat: {},
  // ── Nothing waits ───────────────────────────────────────────────────────
  msg_ack: {
    why: "A receipt. Lost, the sender's entry stays and its queue asks before it resends (`ask`), so the answer comes again.",
  },
  pkt_ack: {
    why: "A receipt. Lost, the sender's entry stays and its queue asks before it resends (`ask`), so the answer comes again.",
  },
  delivery_state_request: {
    why: HANDSHAKE_WHY,
  },
  delivery_state: {
    why: HANDSHAKE_WHY,
  },
  delivery_have_request: {
    why: HANDSHAKE_WHY,
  },
  delivery_have: {
    why: HANDSHAKE_WHY,
  },
  "file:resume": {
    why: "The receiver's answer to a file header on a live line. Without it the sender starts at chunk 0 — slower, nothing lost.",
  },
  call: {
    why: "Offer, answer, ICE, ringing and hangup of a running call. A signal older than its call is useless; the call's own delivery is the ring, and a ringing older than 45 s is thrown away.",
  },
  group_call_key: {
    why: "The key of a running group call, handed out by its encryption layer. Useless once the call is over; a device that joins later gets the current key.",
  },
  id: {
    why: "The introduction of a line, sent on every connection setup. Offline, there is no line to introduce; the next connection sends it again.",
  },
  profile_share: {
    why: "Nothing is stored: the current profile (and avatar) is built and sent again on every connect to this contact, by every device of mine — its row `profile-share` in DELIVERY_RULES says so in every column (4351a).",
  },
  device_roster: {
    why: "Nothing is stored: the current device list is built and sent again on every connect to a roster peer, by every device of mine — its row `device-roster` in DELIVERY_RULES (4351a).",
  },
  // ── A queue of its own ──────────────────────────────────────────────────
  group_areas: {
    ends: {
      why: NO_END_FOUND_WHY,
    },
    why: "The area config is parked when the send did not go out.",
  },
  mls_welcome: {
    ends: {
      why: NO_END_FOUND_WHY,
    },
    why: "The welcome waits and is sent on the next connect; the founder's membership reconcile offers it again.",
  },
};

/**
 * 4454al: THE ROWS ARE THE CORE'S (card 0 part `delivery`,
 * `transport::delivery::outbound`): what each tag's send waits on. Above are
 * the reasons beside them; the table itself is filled from the core on first
 * touch — nothing reads the core while this module loads (3421) — and keeps
 * the compiler's check that every tag of `OutboundKey` has its row.
 */
type RuleWhy = { [member: string]: unknown };

function withWhy(row: unknown, why: unknown): unknown {
  if (!why || typeof why !== "object") return row;
  const out: Record<string, unknown> = row && typeof row === "object" ? { ...(row as Record<string, unknown>) } : {};
  for (const [k, v] of Object.entries(why as Record<string, unknown>)) out[k] = k === "why" ? v : withWhy(out[k], v);
  return Object.freeze(out);
}

let coreRows: Record<OutboundKey, OutboundRule> | null = null;

function rows(): Record<OutboundKey, OutboundRule> {
  if (coreRows) return coreRows;
  const fromCore = deliveryAsk<Record<string, unknown>>({ q: "outboundRows" });
  const out = {} as Record<OutboundKey, OutboundRule>;
  for (const key of Object.keys(OUTBOUND_WHY) as OutboundKey[]) out[key] = withWhy(fromCore[key], OUTBOUND_WHY[key]) as OutboundRule;
  return (coreRows = out);
}

export const OUTBOUND_P2P: Record<OutboundKey, OutboundRule> = (() => {
  const table = {} as Record<OutboundKey, OutboundRule>;
  for (const key of Object.keys(OUTBOUND_WHY) as OutboundKey[]) {
    Object.defineProperty(table, key, { enumerable: true, get: () => rows()[key] });
  }
  return Object.freeze(table);
})();
