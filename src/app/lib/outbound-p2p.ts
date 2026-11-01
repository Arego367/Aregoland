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
import { RESTORE_TTL_MS } from "@/app/lib/history-restore";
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
const RESTORE_DEADLINE: ExpiryRule = {
  ends: "deadline",
  afterMs: RESTORE_TTL_MS,
  quietAfter: null,
  absence: { holds: "never", why: "A restore or resync order is a question between two devices about history, not a sending to an absent person; the absence holds only 1:1 text and file (1827)." },
  why: "The order lies for `RESTORE_TTL_MS` (seven days) and is then cleared when read. There is no receipt, so no run can be counted as unacknowledged.",
};

export const OUTBOUND_P2P: Record<OutboundKey, OutboundRule> = {
  // ── Kinds of the delivery door ──────────────────────────────────────────
  "untagged:message": { row: "message" },
  "untagged:group-message": { row: "group-message" },
  file: { row: "file" },
  "file:group": { row: "group-file" },
  calendar_invite: { row: "calendar" },
  calendar_invite_cancel: { row: "calendar-revoke" },
  task_invite: { row: "task" },
  task_invite_revoke: { row: "task-revoke" },
  task_list_invite: { row: "task-list" },
  task_list_invite_revoke: { row: "task-list-revoke" },
  group_event: { row: "group-timeline" },
  moment_start: { row: "group-moment" },
  moment_chunk: { row: "group-moment" },
  moment_revoke: { row: "group-moment" },
  moment_react: { row: "group-moment" },
  moment_comment: { row: "group-moment" },
  // 1490af: the receiver's two control frames around a moment medium it did not take in.
  moment_media_hold: { waits: "never", why: "An answer to a moment head on the same line, like a receipt: it stops the chunks of that one transfer. Lost, the sender sends them to the end and the receiver drops them — nothing is missing, only bytes were spent." },
  moment_media_request: {
    waits: "own-queue",
    queue: "moments.ts (mediaWaiting.asked)",
    ends: { ends: "event", by: "the medium lies on this device, or the moment is gone", why: "The ask is the person's „laden“ on one moment; it is kept on the moment and asked again on each connect to the device that delivered it, and whenever no byte came for MOMENT_MEDIA_STALL_MS (3892); the holder runs one transfer per line and moment at a time. 4220i: it names the first chunk still missing (`from`), so a transfer the line broke off goes on where it stopped; my own reachable devices are asked for the original beside it over the byte mesh (`mom:`, nest-byte-transport.ts). A clock would take the yes away from someone whose sender is just away longer." },
    why: "The ask waits on the moment and goes out on the next connect to the device that has the medium.",
  },
  pinboard_post: { row: "group-area" },
  // 2950q: the attachment queue is a circle receipt queue of the `group-area`
  // row — acknowledged once the bytes lie in the member's store.
  attachment_start: { row: "group-area" },
  attachment_chunk: { row: "group-area" },
  bring_list_post: { row: "group-area" },
  food_offer_post: { row: "group-area" },
  meal_suggestion_post: { row: "meal-suggestion" },
  poll_post: { row: "group-area" },
  timetable_plan: { row: "group-area" },
  cost_item: { row: "group-area" },
  budget_item: { row: "group-area" },
  group_call_ring: { row: "group-call" },
  group_call_cancel: { row: "group-call" },
  // The twelve with their transport at the feature (1874): the row answers
  // both questions; that the send goes through their queue is Level 2 / S4.
  task_status_update: { row: "task-status" },
  task_list_item_status: { row: "task-list-item-status" },
  task_invite_decline: { row: "task-decline" },
  task_approval_report: { row: "task-approval-report" },
  task_approval_decision: { row: "task-approval-decision" },
  family_reward: { row: "family-reward" },
  calendar_rsvp: { row: "calendar-rsvp" },
  calendar_proposal: { row: "calendar-proposal" },
  calendar_proposal_response: { row: "calendar-proposal-response" },
  event_alternative_proposal: { row: "calendar-counter" },

  // ── Nothing waits ───────────────────────────────────────────────────────
  msg_ack: { waits: "never", why: "A receipt. Lost, the sender's entry stays and its queue asks before it resends (`ask`), so the answer comes again." },
  pkt_ack: { waits: "never", why: "A receipt. Lost, the sender's entry stays and its queue asks before it resends (`ask`), so the answer comes again." },
  delivery_state_request: { waits: "never", why: HANDSHAKE_WHY },
  delivery_state: { waits: "never", why: HANDSHAKE_WHY },
  delivery_have_request: { waits: "never", why: HANDSHAKE_WHY },
  delivery_have: { waits: "never", why: HANDSHAKE_WHY },
  "file:resume": { waits: "never", why: "The receiver's answer to a file header on a live line. Without it the sender starts at chunk 0 — slower, nothing lost." },
  call: { waits: "never", why: "Offer, answer, ICE, ringing and hangup of a running call. A signal older than its call is useless; the call's own delivery is the ring, and a ringing older than 45 s is thrown away." },
  group_call_key: { waits: "never", why: "The key of a running group call, handed out by its encryption layer. Useless once the call is over; a device that joins later gets the current key." },
  id: { waits: "never", why: "The introduction of a line, sent on every connection setup. Offline, there is no line to introduce; the next connection sends it again." },
  profile_share: { waits: "never", why: "Nothing is stored: the current profile (and avatar) is built and sent again on every connect to this contact." },
  device_roster: { waits: "never", why: "Nothing is stored: the current device list is built and sent again on every connect to a roster peer." },
  msg_delete: { waits: "never", why: "No queue: offline, the other side keeps the message. That this is a hole and not an answer is measured at 2150 (item 2)." },

  // ── A queue of its own ──────────────────────────────────────────────────
  history_restore_request: { waits: "own-queue", queue: "history-restore.ts (ask)", ends: RESTORE_DEADLINE, why: "The ask waits and is sent again on the next connect to this chat." },
  history_restore_chunk: { waits: "own-queue", queue: "history-restore.ts (grant)", ends: RESTORE_DEADLINE, why: "The granted restore waits and is sent again, chunk by chunk, on the next connect." },
  calendar_resync_offer: { waits: "own-queue", queue: "calendar-resync.ts", ends: RESTORE_DEADLINE, why: "The resync order waits; a batch that did not go out keeps the order for the next connect." },
  msg_edit: { waits: "own-queue", queue: "edit-pending.ts", ends: { ends: "not-found", openAt: "2150", why: NO_END_FOUND_WHY }, why: "The correction waits and goes after its message on the next connect." },
  chat_clear: { waits: "own-queue", queue: "chats.ts (savePendingChatClear)", ends: { ends: "not-found", openAt: "2150", why: NO_END_FOUND_WHY }, why: "„Delete for both“ on a whole chat waits for the next connect." },
  booking_relay: { waits: "own-queue", queue: "booking-pending.ts", ends: { ends: "not-found", openAt: "2150", why: NO_END_FOUND_WHY }, why: "The booking waits and the peer is woken." },
  absence_relay: { waits: "own-queue", queue: "absence-pending.ts", ends: { ends: "not-found", openAt: "2150", why: NO_END_FOUND_WHY }, why: "The absence waits and the peer is woken." },
  pocket_money_config: { waits: "own-queue", queue: "pocket-money.ts", ends: { ends: "not-found", openAt: "2150", why: NO_END_FOUND_WHY }, why: "Parked when the send did not go out." },
  pocket_money_entry: { waits: "own-queue", queue: "pocket-money.ts", ends: { ends: "not-found", openAt: "2150", why: NO_END_FOUND_WHY }, why: "Parked when the send did not go out." },
  pocket_money_request: { waits: "own-queue", queue: "pocket-money.ts", ends: { ends: "not-found", openAt: "2150", why: NO_END_FOUND_WHY }, why: "Parked when the send did not go out." },
  family_round: { waits: "own-queue", queue: "family-round.ts", ends: { ends: "not-found", openAt: "2150", why: NO_END_FOUND_WHY }, why: "Parked when the send did not go out." },
  group_areas: { waits: "own-queue", queue: "group-areas.ts", ends: { ends: "not-found", openAt: "2150", why: NO_END_FOUND_WHY }, why: "The area config is parked when the send did not go out." },
  shopping_list_post: { waits: "own-queue", queue: "shopping-list.ts", ends: { ends: "not-found", openAt: "2150", why: NO_END_FOUND_WHY }, why: "Parked when the send did not go out." },
  room_task_upsert: { waits: "own-queue", queue: "room-task-pending.ts", ends: { ends: "not-found", openAt: "2150", why: NO_END_FOUND_WHY }, why: "Parked when the send did not go out." },
  room_task_remove: { waits: "own-queue", queue: "room-task-pending.ts", ends: { ends: "not-found", openAt: "2150", why: NO_END_FOUND_WHY }, why: "Parked when the send did not go out." },
  room_task_comment: { waits: "own-queue", queue: "room-task-pending.ts", ends: { ends: "not-found", openAt: "2150", why: NO_END_FOUND_WHY }, why: "Parked when the send did not go out." },
  mls_welcome: { waits: "own-queue", queue: "mls/welcome-pending.ts", ends: { ends: "not-found", openAt: "2150", why: NO_END_FOUND_WHY }, why: "The welcome waits and is sent on the next connect; the founder's membership reconcile offers it again." },
};
