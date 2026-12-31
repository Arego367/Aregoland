/**
 * The wire tags of the pair line — the handle every p2p send carries
 * (2148i, slice S1 of the door form in 2148h).
 *
 * WHY THE TAG. Every p2p send, whatever its way, ends in ONE primitive of the
 * `P2PManager`: `encryptForConn` (or `encryptForRelay`, the text format). The
 * tag it passes there is what the other side reads to tell the kinds apart.
 * Until 2148i it was an optional `string`, so a new send way could invent a
 * tag and nothing asked what happens to it when the other side is offline.
 * Now the primitive takes an {@link OutboundKey}, a closed union, and
 * `outbound-p2p.ts` holds a `Record` over the same union: a new tag without a
 * row there is a translation error, the same hold `DELIVERY_RULES` has.
 *
 * THE TAGS ARE A WIRE CONTRACT. {@link WireTag} lists them letter for letter as
 * they stood at the call sites; the compact frame packs them into its bytes
 * (`wire-frame.ts`) and the text format puts them into `_st`/`t`. Renaming one
 * cuts off every older peer (**P18**).
 *
 * WHY THERE ARE KEYS THAT ARE NOT TAGS. Two things on the wire are not one
 * tag per kind, and a row per tag would be untrue for them:
 *
 *  - **The untagged text.** The plain message, the task comment and the circle
 *    text go out with NO tag at all, and "no tag" is a format of its own. They
 *    get named keys that write nothing new: {@link wireAppType} returns
 *    `undefined` for them, exactly what the call sites passed before.
 *  - **`file`.** One tag carries the 1:1 file, the circle file (header and
 *    chunks) and the receiver's `file_resume` reply. Three different answers
 *    to "what if the other side is offline", one string on the wire. The
 *    circle file and the resume reply get their own keys, which write `file`.
 *
 * WHAT THIS DOES NOT HOLD, named (2148h §1): a new send under an EXISTING key
 * inherits that key's answer, and a cast defeats any type. Reaching the channel
 * past the primitive is the subject of the lint bolts (2148j).
 */

/** Every tag that stands on the pair line, letter for letter. */
export type WireTag =
  | "msg_ack"
  | "pkt_ack"
  | "delivery_state_request"
  | "delivery_state"
  | "delivery_have_request"
  | "delivery_have"
  | "file"
  | "msg_edit"
  | "msg_delete"
  | "group_msg_edit"
  | "group_msg_delete"
  | "chat_clear"
  | "calendar_invite"
  | "calendar_invite_cancel"
  | "calendar_rsvp"
  | "calendar_proposal"
  | "calendar_proposal_response"
  | "event_alternative_proposal"
  | "history_restore_request"
  | "history_restore_chunk"
  | "calendar_resync_offer"
  | "booking_relay"
  | "absence_relay"
  | "mls_welcome"
  | "moment_start"
  | "moment_chunk"
  | "moment_revoke"
  | "moment_react"
  | "moment_comment"
  | "moment_media_hold"
  | "moment_media_request"
  | "group_call_ring"
  | "group_call_cancel"
  | "group_call_live"
  | "group_call_key"
  | "pocket_money_config"
  | "pocket_money_entry"
  | "pocket_money_request"
  | "family_round"
  // 5737: the Nest invitation and its answer.
  | "nest_invite"
  | "nest_invite_answer"
  | "house_points"
  | "house_chat"
  | "group_areas"
  | "pinboard_post"
  | "bring_list_post"
  | "food_offer_post"
  | "meal_suggestion_post"
  | "shopping_list_post"
  | "poll_post"
  | "timetable_plan"
  | "cost_item"
  | "budget_item"
  | "points_item"
  | "attachment_start"
  | "attachment_chunk"
  | "task_invite"
  | "task_status_update"
  | "task_list_invite"
  | "task_list_item_status"
  | "task_list_invite_revoke"
  | "task_invite_revoke"
  | "task_invite_decline"
  | "task_approval_report"
  | "task_approval_decision"
  | "room_task_upsert"
  | "room_task_remove"
  | "room_task_comment"
  | "call"
  | "group_event"
  | "profile_share"
  | "device_roster"
  | "id";

/**
 * Keys that are not a tag of their own, and what each writes on the wire.
 * `null` = nothing: the frame goes out untagged, as it always did.
 */
export const WIRE_TAG_OF_ALIAS = {
  "untagged:message": null,
  "untagged:group-message": null,
  "file:group": "file",
  "file:house": "file",
  "file:resume": "file",
} as const satisfies Record<string, WireTag | null>;

export type WireAlias = keyof typeof WIRE_TAG_OF_ALIAS;

/** What a send names at the primitive: a tag, or an alias that writes one (or none). */
export type OutboundKey = WireTag | WireAlias;

/**
 * The app type that goes on the wire for this key — the tag itself, the tag
 * an alias writes, or `undefined` for the untagged text.
 */
export function wireAppType(key: OutboundKey): WireTag | undefined {
  if (Object.prototype.hasOwnProperty.call(WIRE_TAG_OF_ALIAS, key)) {
    return WIRE_TAG_OF_ALIAS[key as WireAlias] ?? undefined;
  }
  return key as WireTag;
}
