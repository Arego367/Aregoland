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
//! * **the ways that stream** (5984s): a 1:1 file (`sendFile`) — not refused
//!   for good, as frames or one body to the Nest without a line, only over
//!   the proven line, its timer only when chunks were left to send and the
//!   peer receipts files (`fileAck`, 802, 879); a moment (`sendMoment`) and
//!   a circle attachment (`sendAttachment`, nothing to send, nothing goes)
//!   likewise, cut into chunks of the core's size (`chunk`, 3005x); which
//!   form of a moment's medium goes and from which chunk (`momentPlan`,
//!   1490be, 4220i); an avatar's segments like the shared profile
//!   (`sendAvatarChunks`, 69b, card 4.60);
//! * **the peer's capabilities** (`caps`, 5984c): every capability an
//!   introduction claims (`p2p_signal.rs`, in the order it writes them), the
//!   line's flag that keeps it, and whether a teardown forgets it — the ones
//!   a stale „yes" would mislead after the peer went back to an older
//!   version (1816, 1758, 1758l/m, 1818, 2950q, 1490be, 0.1.106, card 0.70,
//!   2943 G LOW 9); the receipt capabilities of 4348d–4350e stand until the
//!   next introduction sets them anew, a stale „yes" only keeps an entry
//!   waiting for its receipt;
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
    ("sendPointsItem", &["group-area"]),
    ("sendGroupAreaConfig", &["group-area-switch"]),
    ("sendEdit", &["message-edit"]),
    ("sendDelete", &["message-delete"]),
    ("sendGroupEdit", &["message-edit"]), // 7140
    ("sendGroupDelete", &["message-delete"]),
    ("sendChatClear", &["chat-clear"]),
    ("sendHistoryRestoreRequest", &["history-restore-ask"]),
    ("sendHistoryRestoreChunk", &["history-restore-grant"]),
    ("sendCalendarResyncOffer", &["calendar-resync"]),
    ("sendBookingRelay", &["booking"]),
    ("sendRoomTaskUpsert", &["room-task"]),
    ("sendRoomTaskComment", &["room-task"]),
    ("sendRoomTaskRemove", &["room-task-revoke"]),
    ("sendHousePoints", &["house-points"]),
    ("sendHouseChat", &["house-chat"]),
    ("sendHouseFile", &["house-chat"]),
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

/// 5984s: a 1:1 file (2943, 4220bo, 886): not refused for good, as frames to the Nest without a line, only over the proven line.
const FILE: &[&str] = &["refused", "nestFrames", "closed"];
/// 5984s: a moment (4220bo, 886): as frames to the Nest without a line, only over the proven line.
const MEDIA: &[&str] = &["nestFrames", "closed"];
/// 5984s: a circle attachment (11.20): as a moment, and an empty one goes nowhere on the line.
const ATTACHMENT: &[&str] = &["nestFrames", "closed", "items"];

/// 3005x: an attachment's chunk (characters of its data URL), as a moment's (`moment_rx::CHUNK_CHARS`).
pub const ATTACHMENT_CHUNK_CHARS: usize = 14_000;

/// 5984c: the capabilities a teardown forgets (`teardownPeer`); the next introduction sets them anew.
const TEARDOWN: &[&str] = &[
    "haveCapable",
    "groupAckCapable",
    "groupAreaAckCapable",
    "mealSuggestionCapable",
    "groupTimelineAckCapable",
    "spreadAckCapable",
    "attachmentAckCapable",
    "momentSmallCapable",
    "compactWire",
    "deliveryCapable",
    "planAckCapable",
];

/// The line's flag for a claimed capability: `peer` and the name with its first letter raised.
fn flag(field: &str) -> String {
    let mut f = String::from("peer");
    let mut chars = field.chars();
    if let Some(first) = chars.next() {
        f.extend(first.to_uppercase());
        f.push_str(chars.as_str());
    }
    f
}

/// 448ag: how long a sent 1:1 text waits for its receipt before the peer counts as gone (ms).
pub const ACK_MS: u64 = 6_000;
/// 802 (4.77): a file's receipt waits longer — the receiver puts a large file together first (ms).
pub const FILE_ACK_MS: u64 = 30_000;

/// What follows a sent packet: the receipt timer (448ag) or the Welcome's Nest order dropped (4354m).
/// 5984r: a group text or file arms it only towards a member that receipts group content (1758).
const AFTER: &[(&str, &str)] = &[("send", "ack"), ("sendMlsWelcome", "welcome"), ("sendGroupText", "groupAck"), ("sendGroupFile", "groupFileAck"), ("sendFile", "fileAck")];

/// Every plain way: its checks in order and its seal tag.
const ROWS: &[(&str, &[&str], &str)] = &[
    ("sendMealSuggestion", CONTENT, "meal_suggestion_post"),
    ("sendEdit", CONTENT, "msg_edit"),
    ("sendGroupEdit", CONTENT, "group_msg_edit"), // 7140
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
    ("sendPointsItem", CONTENT, "points_item"),
    ("sendPocketMoneyEntry", CONTENT, "pocket_money_entry"),
    ("sendPocketMoneyRequest", CONTENT, "pocket_money_request"),
    ("sendFamilyRound", CONTENT, "family_round"),
    ("sendNestInvite", CONTENT, "nest_invite"),
    ("sendNestInviteAnswer", CONTENT, "nest_invite_answer"),
    ("sendHousePoints", CONTENT, "house_points"),
    ("sendHouseChat", CONTENT, "house_chat"),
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
    ("sendGroupDelete", REVOKE, "group_msg_delete"), // 7140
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
    ("sendFile", FILE, "file"),
    ("sendMoment", MEDIA, "moment_start"),
    ("sendHouseFile", MEDIA, "file:house"), // 7197
    ("sendAttachment", ATTACHMENT, "attachment_start"),
    ("sendAvatarChunks", SHARE, "profile_share"),
];

/// 4477vh: the seal tag of a streamed way's further pieces where it differs from its head's.
const PIECES: &[(&str, &str)] = &[("sendMoment", "moment_chunk"), ("sendAttachment", "attachment_chunk")];

/// `{"sendtable": {"q": "kinds" | "row" | "ways" | "arm" | "ackMs" | "fileAckMs" | "chunk" | "momentPlan" | "caps" | "nestNumbers" | "nestFits" | "nestMayHand" | "nestRead" | "nestSteps" | "sigQueues" | "sigKeep" | "sigClearMay" | "sigWrite" | "sigAckGate" | "sigMove", "way": "…"}}` (`arm` also `id`, `room`,
/// for a group way `groupAck`, for a file `delivery` and `rest`; `momentPlan` takes `small`, `capable`, `from`, `total`).
/// An optional yes/no; any other value is an error.
fn opt_bool(m: &mut Members, key: &str) -> Result<Option<bool>, CoreError> {
    match m.opt_value(key).map_err(bad)? {
        None => Ok(None),
        Some(Value::Bool(b)) => Ok(Some(b)),
        Some(_) => Err(bad(format!("`{key}` is not a yes/no"))),
    }
}

/// 5984j: the six chat-signal queues of the pot, in the order they are swept.
pub const CHAT_SIGNAL_QUEUES: [&str; 6] = ["edit", "delete", "clear", "restore-ask", "restore-grant", "resync"];

/// 5984e: the largest medium the Nest holds for an offline peer (bytes) and the
/// wait before an unanswered body hand-off is tried again.
pub const NEST_MEDIA_MAX_BYTES: f64 = 8.0 * 1024.0 * 1024.0;
pub const NEST_BODY_RETRY_MS: u64 = 65_000;

/// A JavaScript number across the border: a number, or "Infinity" / "-Infinity" / "NaN".
fn js_num(m: &mut Members, key: &str) -> Result<f64, CoreError> {
    match m.opt_value(key).map_err(bad)? {
        Some(Value::Number(n)) => n.as_f64().ok_or_else(|| bad(format!("`{key}` is not a number"))),
        Some(Value::String(t)) if t == "Infinity" => Ok(f64::INFINITY),
        Some(Value::String(t)) if t == "-Infinity" => Ok(f64::NEG_INFINITY),
        Some(Value::String(t)) if t == "NaN" => Ok(f64::NAN),
        _ => Err(bad(format!("`{key}` is not a number"))),
    }
}

/// 5984e: the steps of a Nest hand-off, in their order. Frames that fit go as
/// frames; else one body — to their Nest only while their line still stands.
fn nest_steps(their: bool, mine: bool, frames_fit: bool, body_form: bool, their_line: bool) -> Vec<&'static str> {
    let mut out = Vec::new();
    if !frames_fit {
        if their && body_form && their_line { out.push("theirBody"); }
        if mine && body_form { out.push("myBody"); }
        return out;
    }
    if their { out.push("theirFrames"); }
    if mine { out.push(if body_form { "myFramesElseBody" } else { "myFrames" }); }
    out
}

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
                    let pieces = PIECES.iter().find(|(w, _)| *w == way).map_or(*tag, |(_, t)| *t);
                    json!({ "steps": steps, "tag": tag, "after": after, "pieces": pieces })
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
            let group_ack = opt_bool(&mut m, "groupAck")?;
            let delivery = opt_bool(&mut m, "delivery")?;
            let rest = opt_bool(&mut m, "rest")?;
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
                // 5984s (802, 879): a 1:1 file only on a pair room, towards a peer that
                // receipts files, and only when chunks were left to send — a receiver
                // that had it all receipted already, the timer would run into nothing.
                Some("fileAck") => {
                    let (Some(delivery), Some(rest)) = (delivery, rest) else {
                        return Err(bad(format!("`{way}` asks whether the peer receipts files and whether chunks were left")));
                    };
                    if id && room.contains(':') && delivery && rest { json!(FILE_ACK_MS) } else { Value::Null }
                }
                _ => Value::Null,
            }
        }
        // 3005x: the chunk a streamed way cuts its medium into (characters).
        "chunk" => {
            let way = m.string("way").map_err(bad)?;
            match way.as_str() {
                "sendMoment" => json!(super::moment_rx::CHUNK_CHARS),
                "sendAttachment" => json!(ATTACHMENT_CHUNK_CHARS),
                other => return Err(bad(format!("`{other}` cuts no chunks"))),
            }
        }
        // 1490be: the small form only when one was made and the peer reads it;
        // 4220i: an ask's start chunk only for the original, inside the medium.
        "momentPlan" => {
            let small = m.bool("small").map_err(bad)?;
            let capable = m.bool("capable").map_err(bad)?;
            let total = m.number("total").map_err(bad)?;
            let from = m.opt_value("from").map_err(bad)?;
            let use_small = small && capable;
            let first = match from.as_ref().and_then(Value::as_f64) {
                Some(f) if !use_small && f.fract() == 0.0 && f > 0.0 && f < total && f <= 9_007_199_254_740_991.0 => f as u64,
                _ => 0,
            };
            json!({ "small": use_small, "first": first })
        }
        // 5984c: the capabilities, their flags and what a teardown forgets.
        "caps" => {
            let all = crate::formats::p2p_signal::CAPS.iter().chain(["compactWire"].iter()).chain(crate::formats::p2p_signal::CAPS_AFTER_WIRE.iter());
            json!(all.map(|f| json!({ "field": f, "flag": flag(f), "teardown": TEARDOWN.contains(f) })).collect::<Vec<_>>())
        }
        "ackMs" => json!(ACK_MS),
        "fileAckMs" => json!(FILE_ACK_MS),
        // 5984e: the Nest hand-off — its numbers, the medium limit (NaN fits, as `!(n > max)`),
        // the gate (pair room only; a frames hand-off only with something to receipt),
        // whether the frames are read, and the steps in their order.
        "nestNumbers" => json!({ "mediaMaxBytes": NEST_MEDIA_MAX_BYTES as u64, "bodyRetryMs": NEST_BODY_RETRY_MS }),
        "nestFits" => {
            let bytes = js_num(&mut m, "bytes")?;
            json!(!(bytes > NEST_MEDIA_MAX_BYTES))
        }
        "nestMayHand" => {
            let room = m.string("room").map_err(bad)?;
            let receipts = m.opt_number("receipts").map_err(bad)?;
            json!(room.contains(':') && receipts.is_none_or(|r| r > 0.0))
        }
        "nestRead" => {
            let their = m.bool("theirNest").map_err(bad)?;
            let mine = m.bool("myNest").map_err(bad)?;
            json!(their || mine)
        }
        "nestSteps" => {
            let their = m.bool("theirNest").map_err(bad)?;
            let mine = m.bool("myNest").map_err(bad)?;
            let fit = m.bool("framesFit").map_err(bad)?;
            let body = m.bool("bodyForm").map_err(bad)?;
            let line = m.bool("theirLine").map_err(bad)?;
            json!(nest_steps(their, mine, fit, body, line))
        }
        // 5984j: the chat-signal queues of the pot (`chat-signals.ts`) — their
        // order; a correction and a deletion replace the older entry of the
        // same message, the others hold one per line; „delete for both" of a
        // chat only on a pair room; a removal writes only when it took
        // something away; receipts and asks only on a line with a target; the
        // old clear mark at start: skip, lay (then unmark) or unmark.
        "sigQueues" => json!(CHAT_SIGNAL_QUEUES),
        "sigKeep" => {
            let queue = m.string("queue").map_err(bad)?;
            if !CHAT_SIGNAL_QUEUES.contains(&queue.as_str()) {
                return Err(bad(format!("no chat-signal queue `{queue}`")));
            }
            json!(if queue == "edit" || queue == "delete" { "message" } else { "line" })
        }
        "sigClearMay" => json!(m.string("room").map_err(bad)?.contains(':')),
        "sigWrite" => {
            let before = m.number("before").map_err(bad)?;
            let after = m.number("after").map_err(bad)?;
            json!(after != before)
        }
        "sigAckGate" => {
            let ids = m.number("ids").map_err(bad)?;
            let target = m.bool("target").map_err(bad)?;
            json!(ids > 0.0 && target)
        }
        "sigMove" => {
            let target = m.bool("target").map_err(bad)?;
            let marked = m.bool("marked").map_err(bad)?;
            let pending = m.bool("pending").map_err(bad)?;
            json!(if !target { "skip" } else if marked && !pending { "lay" } else { "unmark" })
        }
        other => return Err(bad(format!("no question `{other}`"))),
    };
    m.done().map_err(bad)?;
    Ok(out)
}
