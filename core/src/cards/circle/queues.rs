//! The circle queues and the resend wake (CEO 3642au item 5, 3642x).
//!
//! WHAT WAS WRONG. The resend wake (`resend-wake.ts`, 2076v) knocks a device
//! that is measured off the line while „an item for it is still being
//! tried" — and the web asked only the delivery orders and the pending files
//! that question. The eleven circle queues (pinboard, bring list, food,
//! shared meals, poll, timetable, costs, budget, moments, attachments, the
//! group timeline; `circle-receipt-queues.ts`) were never asked: a group
//! entry for a phone that was off waited silently until both happened to be
//! online at the same time — the very case 2076v was built for (Support
//! #129). Two of those queues (timetable, shared meals) were not even in the
//! list of rooms the waker sweeps (`chats.ts ROOM_PENDING_PREFIXES`).
//!
//! THE RULE. A pair room has a live circle entry when one of its circle
//! queues holds an entry whose trying has not ended — the very test the
//! resend loop skips an entry on (`flushReceiptQueue`: `tryingEnded` of its
//! `_receipt.triesUntil`, [`trying_ended`]). An entry without a deadline (a
//! stock entry from before 1758l) is still tried, so it is live; the waker's
//! own cap (12 knocks per absence, bound 6) ends that. Each queue is read the
//! way its loader reads it — the same entries, the same refusals of broken
//! data — so the waker never knocks for something the flush would not send.
//!
//! The answers feed the waker's `hasLiveItem` and `listWaitingRooms`; nothing
//! here writes.

use serde_json::{json, Value};

use crate::doors::{families, KeyFamily};
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;
use crate::transport::delivery::rule::trying_ended;
use crate::viewmodel::{Context, CoreError};

/// How a queue's loader reads its list.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Loader {
    /// `readLocalList` (through the store's shelf): a list, else nothing.
    List,
    /// `loadMomentPending`: the committed store only (no shelf — a queue
    /// must not hold a packet that lies nowhere).
    Committed,
    /// `loadAttachmentPending`: an id alone (before 2950q) is an entry
    /// without marks; an object needs a string `attachmentId`.
    Attachment,
    /// `loadGroupEventPending`: only objects with a string `key`.
    GroupEvent,
}

/// The eleven circle queues, in the order of `CIRCLE_RECEIPT_QUEUES`.
const QUEUES: [(KeyFamily, Loader); 11] = [
    (families::AREGOLAND_PINBOARD_PENDING_, Loader::List),
    (families::AREGOLAND_BRING_PENDING_, Loader::List),
    (families::AREGOLAND_FOOD_PENDING_, Loader::List),
    (families::AREGOLAND_MEAL_SUGGESTION_PENDING_, Loader::List),
    (families::AREGOLAND_POLL_PENDING_, Loader::List),
    (families::AREGOLAND_GROUP_TIMETABLE_PENDING_, Loader::List),
    (families::AREGOLAND_COST_PENDING_, Loader::List),
    (families::AREGOLAND_BUDGET_PENDING_, Loader::List),
    (families::AREGOLAND_MOMENTS_PENDING_, Loader::Committed),
    (families::AREGOLAND_ATTACHMENT_PENDING_, Loader::Attachment),
    (families::AREGOLAND_GROUP_EVENT_PENDING_, Loader::GroupEvent),
];

#[derive(Debug, Clone)]
pub enum QueuesQuery {
    /// Does this pair room hold a circle entry still being tried at `now`?
    Live { room_id: String, now: f64 },
    /// Every pair room that does, in code-unit order.
    LiveRooms { now: f64 },
}

impl QueuesQuery {
    pub fn parse(v: Value) -> Result<QueuesQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "queues question")?;
        let q = match q.as_str() {
            "live" => QueuesQuery::Live { room_id: m.string("roomId")?, now: m.number("now")? },
            "liveRooms" => QueuesQuery::LiveRooms { now: m.number("now")? },
            other => return Err(format!("queues question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

pub fn query(cx: &Context, q: QueuesQuery) -> Result<Value, CoreError> {
    Ok(match q {
        QueuesQuery::Live { room_id, now } => Value::Bool(live(cx, &room_id, now)),
        QueuesQuery::LiveRooms { now } => json!(live_rooms(cx, now)),
    })
}

/// The entries of one queue on one room, as its loader gives them.
fn entries(cx: &Context, family: KeyFamily, loader: Loader, room_id: &str) -> Vec<Jv> {
    let key = family.key(room_id);
    let raw = match loader {
        Loader::Committed => cx.store.get_committed(&key),
        _ => cx.store.get(&key),
    }
    .ok()
    .flatten();
    // Nothing there, or an empty text: no list (`JSON.parse("")` throws,
    // and every loader catches it).
    let Some(raw) = raw.filter(|r| !r.is_empty()) else { return Vec::new() };
    let Some(Jv::Arr(list)) = std::str::from_utf8(&raw).ok().and_then(Jv::parse) else { return Vec::new() };
    match loader {
        Loader::List | Loader::Committed => list,
        Loader::Attachment => list
            .into_iter()
            .filter_map(|x| match &x {
                Jv::Str(_) => Some(Jv::Obj(Jv::obj())),
                Jv::Obj(o) if matches!(o.get("attachmentId"), Some(Jv::Str(_))) => Some(x),
                _ => None,
            })
            .collect(),
        Loader::GroupEvent => list.into_iter().filter(|x| matches!(x, Jv::Obj(o) if matches!(o.get("key"), Some(Jv::Str(_))))).collect(),
    }
}

/// `!tryingEnded(receiptOf(item).triesUntil, now)`: marks that are no
/// object, or a deadline that is no number, mean „still tried".
fn still_tried(item: &Jv, now: f64) -> bool {
    let until = match item.get("_receipt") {
        Some(Jv::Obj(r)) => match r.get("triesUntil") {
            Some(Jv::Num(t)) => Some(*t),
            _ => None,
        },
        _ => None,
    };
    // The waker's clock is whole milliseconds (`Date.now()`).
    !trying_ended(until, now as i64)
}

/// Does `room_id` hold a circle entry still being tried at `now`?
pub fn live(cx: &Context, room_id: &str, now: f64) -> bool {
    QUEUES.iter().any(|(family, loader)| entries(cx, *family, *loader, room_id).iter().any(|e| still_tried(e, now)))
}

/// Every room with a live circle entry, sorted as JavaScript's `sort()`
/// sorts strings (by UTF-16 code units), each once.
pub fn live_rooms(cx: &Context, now: f64) -> Vec<String> {
    let mut rooms: Vec<String> = Vec::new();
    for (family, _) in QUEUES.iter() {
        for key in cx.store.members(family).unwrap_or_default() {
            let room = &key.name()[family.prefix().len()..];
            if !rooms.iter().any(|r| r == room) {
                rooms.push(room.to_string());
            }
        }
    }
    rooms.retain(|r| live(cx, r, now));
    rooms.sort_by(|a, b| u16s(a).cmp(&u16s(b)));
    rooms
}
