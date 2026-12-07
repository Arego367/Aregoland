//! The live line's send table (5984b), moved into the core from
//! `src/app/lib/p2p-manager.ts` (`SEND_WAY_KINDS`, `ausweis` and the plain
//! send ways). Asked as card App part `sendtable`:
//!
//! * **the rows a way's room ticket may carry** (`kinds`, 1825ai): a send
//!   way that asks for a ticket takes only one issued for one of its rows —
//!   a retry door that opened a `group-call` fan-out cannot use its tickets
//!   for anything else; a way not in the table carries no row (`null`);
//! * **what a plain way does on its line** (`row`): the checks in their
//!   order and the tag it is sealed under. `nest` — without a ready line the
//!   packet goes to the recipient's Nest (4220az, 4349, 4350); `line` —
//!   without a ready line nothing goes (a live signal, a control frame, a
//!   key); `block` — a peer I blocked gets nothing (2943, card 4.60);
//!   `closed` — content waits for the proven Signal line (454cn, 886); the
//!   group call's key asks that first (2912w). After the checks the packet
//!   is sealed and put on the line; a seal that fails answers `false`.
//!   5984l adds the ways with checks of their own: `items` — nothing to say,
//!   nothing goes (an empty ask or receipt); `haveAsk` — the have-ask only to
//!   a peer that announced it understands it (1816); `ownNest` — a group's
//!   Welcome without a line is carried by MY Nest, sealed to that device, and
//!   the way answers `false` (4354m); and what follows a send (`after`): a
//!   1:1 text arms the receipt timer of 6 s (448ag), a Welcome sent directly
//!   drops its Nest order (4354m);
//! * **whether a sent packet arms its receipt timer** (`arm`): only a way
//!   whose row says so, with a message id, on a pair room — and for how long;
//!   5984r adds the group fan-outs (1188), asked once per member: `refused`
//!   — a member who refused this file for good gets none of it (2943);
//!   `nestFrames` — without a line the file goes to the member's Nest as
//!   frames, or as one body above the inbox's limit (4220bo, 4353d); a group
//!   text or file arms the timer only towards a member that receipts group
//!   content (1758, `groupAck`), a file for 30 s (802, `fileAckMs`);
//!
//! The line, the Nest hand-off, the block lookup, the sealing and the
//! payloads stay on the web; the core says which checks run in which order.

use serde_json::{json, Value};

use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("sendtable: {why}"))
}

/// Which rows (`DeliveryKind`) a way's ticket may carry — derived from the call sites of the door, the retry door and the live fan-out (1825ai).
const KINDS: &[(&str, &[&str])] = &[
    ("send", &["message"]),
    ("sendTaskDiscussion", &["message"]),
    ("sendFile", &["file"]),
    ("sendCalendarInvite", &["calendar"]),
    ("sendCalendarInviteCancel", &["calendar-revoke"]),
    ("sendTaskInvite", &["task"]),
    ("sendTaskInviteRevoke", &["task-revoke"]),
    ("sendTaskListInvite", &["task-list"]),
    ("sendTaskListInviteRevoke", &["task-list-revoke"]),
    ("sendMoment", &["group-moment"]),
    ("sendMomentRevoke", &["group-moment"]),
    ("sendMomentReact", &["group-moment"]),
    ("sendMomentComment", &["group-moment"]),
    ("sendPinboard", &["group-area"]),
    ("sendBringList", &["group-area"]),
    ("sendFoodOffer", &["group-area"]),
    ("sendMealSuggestion", &["meal-suggestion"]),
    ("sendPoll", &["group-area"]),
    ("sendTimetablePlan", &["group-area"]),
    ("sendCostItem", &["group-area"]),
    ("sendBudgetItem", &["group-area"]),
    ("sendGroupAreaConfig", &["group-area-switch"]),
    ("sendEdit", &["message-edit"]),
    ("sendDelete", &["message-delete"]),
    ("sendChatClear", &["chat-clear"]),
    ("sendHistoryRestoreRequest", &["history-restore-ask"]),
    ("sendHistoryRestoreChunk", &["history-restore-grant"]),
    ("sendCalendarResyncOffer", &["calendar-resync"]),
    ("sendBookingRelay", &["booking"]),
    ("sendRoomTaskUpsert", &["room-task"]),
    ("sendRoomTaskComment", &["room-task"]),
    ("sendRoomTaskRemove", &["room-task-revoke"]),
    ("sendShoppingList", &["shopping-list"]),
    ("sendPocketMoneyConfig", &["pocket-money"]),
    ("sendPocketMoneyEntry", &["pocket-money"]),
    ("sendPocketMoneyRequest", &["pocket-money"]),
    ("sendFamilyRound", &["family-round"]),
    ("sendNestInvite", &["nest-invite"]),
    ("sendNestInviteAnswer", &["nest-invite-answer"]),
    ("sendAbsenceRelay", &["absence"]),
    ("sendGroupCallRing", &["group-call"]),
    ("sendGroupCallCancel", &["group-call"]),
    ("sendGroupCallLive", &["group-call"]),
    ("sendAttachment", &["group-area"]),
    ("sendGroupText", &["group-message"]),
    ("sendGroupFile", &["group-file"]),
    ("sendGroupEvent", &["group-timeline"]),
];

/// Content: to a Nest without a line, only over the proven line.
const CONTENT: &[&str] = &["nest", "closed"];
/// A revoke or delete: to a Nest without a line, over any ready line.
const REVOKE: &[&str] = &["nest"];
/// A live content signal: only over a ready, proven line.
const LIVE_CONTENT: &[&str] = &["line", "closed"];
/// A control frame: only over a ready line.
const LIVE: &[&str] = &["line"];
/// Shared profile data: a ready line, no block, the proven line.
const SHARE: &[&str] = &["line", "block", "closed"];
/// The group call's key: the proven line first, then a ready one.
const KEY: &[&str] = &["closed", "line"];
/// The have-ask (1816): a ready line, something to ask, a peer that understands it, no block, the proven line.
const HAVE_ASK: &[&str] = &["line", "items", "haveAsk", "block", "closed"];
/// The have-answer: a ready line, no block, the proven line.
const HAVE: &[&str] = &["line", "block", "closed"];
/// A receipt: a ready line and something to acknowledge.
const RECEIPT: &[&str] = &["line", "items"];
/// A group's Welcome (2912w, 4354m): without a line my Nest carries it; only over the proven line.
const WELCOME: &[&str] = &["ownNest", "closed"];
/// 5984r: one member of a group fan-out (1188, 664, 2943, 4220az): no block, to the member's Nest without a line, only over the proven line.
const GROUP: &[&str] = &["block", "nest", "closed"];
/// 5984r: a group file to one member (4220bo): not refused by them for good, no block, as frames to the Nest without a line, only over the proven line.
const GROUP_FILE: &[&str] = &["refused", "block", "nestFrames", "closed"];

/// 448ag: how long a sent 1:1 text waits for its receipt before the peer counts as gone (ms).
pub const ACK_MS: u64 = 6_000;
/// 802 (4.77): a file's receipt waits longer — the receiver puts a large file together first (ms).
pub const FILE_ACK_MS: u64 = 30_000;

/// What follows a sent packet: the receipt timer (448ag) or the Welcome's Nest order dropped (4354m).
/// 5984r: a group text or file arms it only towards a member that receipts group content (1758).
const AFTER: &[(&str, &str)] = &[("send", "ack"), ("sendMlsWelcome", "welcome"), ("sendGroupText", "groupAck"), ("sendGroupFile", "groupFileAck")];

/// Every plain way: its checks in order and its seal tag.
const ROWS: &[(&str, &[&str], &str)] = &[
    ("sendMealSuggestion", CONTENT, "meal_suggestion_post"),
    ("sendEdit", CONTENT, "msg_edit"),
    ("sendCalendarInvite", CONTENT, "calendar_invite"),
    ("sendCalendarRsvp", CONTENT, "calendar_rsvp"),
    ("sendCalendarProposal", CONTENT, "calendar_proposal"),
    ("sendCalendarProposalResponse", CONTENT, "calendar_proposal_response"),
    ("sendEventAlternativeProposal", CONTENT, "event_alternative_proposal"),
    ("sendHistoryRestoreRequest", CONTENT, "history_restore_request"),
    ("sendHistoryRestoreChunk", CONTENT, "history_restore_chunk"),
    ("sendCalendarResyncOffer", CONTENT, "calendar_resync_offer"),
    ("sendBookingRelay", CONTENT, "booking_relay"),
    ("sendAbsenceRelay", CONTENT, "absence_relay"),
    ("sendMomentReact", CONTENT, "moment_react"),
    ("sendMomentComment", CONTENT, "moment_comment"),
    ("sendPocketMoneyConfig", CONTENT, "pocket_money_config"),
    ("sendGroupAreaConfig", CONTENT, "group_areas"),
    ("sendPinboard", CONTENT, "pinboard_post"),
    ("sendBringList", CONTENT, "bring_list_post"),
    ("sendFoodOffer", CONTENT, "food_offer_post"),
    ("sendShoppingList", CONTENT, "shopping_list_post"),
    ("sendPoll", CONTENT, "poll_post"),
    ("sendTimetablePlan", CONTENT, "timetable_plan"),
    ("sendCostItem", CONTENT, "cost_item"),
    ("sendBudgetItem", CONTENT, "budget_item"),
    ("sendPocketMoneyEntry", CONTENT, "pocket_money_entry"),
    ("sendFamilyReward", CONTENT, "family_reward"),
    ("sendPocketMoneyRequest", CONTENT, "pocket_money_request"),
    ("sendFamilyRound", CONTENT, "family_round"),
    ("sendNestInvite", CONTENT, "nest_invite"),
    ("sendNestInviteAnswer", CONTENT, "nest_invite_answer"),
    ("sendTaskInvite", CONTENT, "task_invite"),
    ("sendTaskStatusUpdate", CONTENT, "task_status_update"),
    ("sendTaskListInvite", CONTENT, "task_list_invite"),
    ("sendTaskListItemStatus", CONTENT, "task_list_item_status"),
    ("sendTaskInviteDecline", CONTENT, "task_invite_decline"),
    ("sendTaskApprovalReport", CONTENT, "task_approval_report"),
    ("sendTaskApprovalDecision", CONTENT, "task_approval_decision"),
    ("sendRoomTaskUpsert", CONTENT, "room_task_upsert"),
    ("sendRoomTaskComment", CONTENT, "room_task_comment"),
    ("sendDelete", REVOKE, "msg_delete"),
    ("sendChatClear", REVOKE, "chat_clear"),
    ("sendCalendarInviteCancel", REVOKE, "calendar_invite_cancel"),
    ("sendMomentRevoke", REVOKE, "moment_revoke"),
    ("sendTaskListInviteRevoke", REVOKE, "task_list_invite_revoke"),
    ("sendTaskInviteRevoke", REVOKE, "task_invite_revoke"),
    ("sendRoomTaskRemove", REVOKE, "room_task_remove"),
    ("sendMomentMediaRequest", LIVE_CONTENT, "moment_media_request"),
    ("sendGroupCallRing", LIVE_CONTENT, "group_call_ring"),
    ("sendGroupCallLive", LIVE_CONTENT, "group_call_live"),
    ("sendMomentMediaHold", LIVE, "moment_media_hold"),
    ("sendGroupCallCancel", LIVE, "group_call_cancel"),
    ("sendDeliveryStateRequest", LIVE, "delivery_state_request"),
    ("sendDeliveryState", LIVE, "delivery_state"),
    ("sendProfileShare", SHARE, "profile_share"),
    ("sendDeviceRoster", SHARE, "device_roster"),
    ("sendGroupCallKey", KEY, "group_call_key"),
    ("send", CONTENT, "untagged:message"),
    ("sendTaskDiscussion", CONTENT, "untagged:message"),
    ("sendDeliveryHaveRequest", HAVE_ASK, "delivery_have_request"),
    ("sendDeliveryHave", HAVE, "delivery_have"),
    ("sendPacketAck", RECEIPT, "pkt_ack"),
    ("sendDeliveryAck", RECEIPT, "msg_ack"),
    ("sendMlsWelcome", WELCOME, "mls_welcome"),
    ("sendGroupText", GROUP, "untagged:group-message"),
    ("sendGroupEvent", GROUP, "group_event"),
    ("sendGroupFile", GROUP_FILE, "file:group"),
];

/// `{"sendtable": {"q": "kinds" | "row" | "ways" | "arm" | "ackMs" | "fileAckMs", "way": "…"}}` (`arm` also `id`, `room`, for a group way `groupAck`).
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "send table question").map_err(bad)?;
    let out = match q.as_str() {
        "kinds" => {
            let way = m.string("way").map_err(bad)?;
            match KINDS.iter().find(|(w, _)| *w == way) {
                Some((_, k)) => json!(k),
                None => Value::Null,
            }
        }
        "row" => {
            let way = m.string("way").map_err(bad)?;
            match ROWS.iter().find(|(w, _, _)| *w == way) {
                Some((_, steps, tag)) => {
                    let after = AFTER.iter().find(|(w, _)| *w == way).map(|(_, a)| *a);
                    json!({ "steps": steps, "tag": tag, "after": after })
                }
                None => return Err(bad(format!("no plain way `{way}`"))),
            }
        }
        "ways" => json!(KINDS.iter().map(|(w, _)| *w).collect::<Vec<_>>()),
        // 448ag: the timer only for a way that arms it, with an id, on a pair room.
        // 5984r: a group way only towards a member that receipts group content
        // (`groupAck`, asked of it) — a file with the longer time.
        "arm" => {
            let way = m.string("way").map_err(bad)?;
            let id = m.bool("id").map_err(bad)?;
            let room = m.string("room").map_err(bad)?;
            let group_ack = match m.opt_value("groupAck").map_err(bad)? {
                None => None,
                Some(Value::Bool(b)) => Some(b),
                Some(_) => return Err(bad("`groupAck` is not a yes/no".into())),
            };
            match AFTER.iter().find(|(w, _)| *w == way).map(|(_, a)| *a) {
                Some("ack") => {
                    if id && room.contains(':') { json!(ACK_MS) } else { Value::Null }
                }
                Some(a @ ("groupAck" | "groupFileAck")) => {
                    let Some(peer) = group_ack else { return Err(bad(format!("`{way}` asks whether the member receipts group content"))) };
                    match (id && peer, a) {
                        (false, _) => Value::Null,
                        (true, "groupAck") => json!(ACK_MS),
                        (true, _) => json!(FILE_ACK_MS),
                    }
                }
                _ => Value::Null,
            }
        }
        "ackMs" => json!(ACK_MS),
        "fileAckMs" => json!(FILE_ACK_MS),
        other => return Err(bad(format!("no question `{other}`"))),
    };
    m.done().map_err(bad)?;
    Ok(out)
}
