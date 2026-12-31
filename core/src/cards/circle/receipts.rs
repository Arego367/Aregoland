//! The circle receipt queues (card 11 11.66, 1758l/1758m/2950q/2754/3460/3911),
//! moved into the core from `src/app/lib/circle-receipts.ts`,
//! `circle-receipt-queues.ts` and `circle-pending-sweep.ts` (4001, part of
//! 3642x). Their liveness for the resend wake is [`super::queues`] (3749).
//!
//! Eleven queues wait for a member's receipt — pinboard, bring list, food,
//! shared meals, poll, timetable, costs, budget, moments, attachments and the
//! group timeline. Each is a local list of its own shape under its own key,
//! written by its own store (`writePinboardPending`, the moments' feed part,
//! …). What they share are the three facts a receipt needs, kept in one
//! reserved member `_receipt` beside the payload: the id the receipt comes
//! back on (`ackId`), the runs that went out without one (`attempts`), until
//! when the entry is tried (`triesUntil`), and — where the object has a place
//! that shows its state — the ledger record it belongs to (`sending`).
//!
//! THE RULES LIVE HERE, THE LISTS STAY WITH THEIR STORES. Every question takes
//! a queue's list as its store's loader gave it (JSON text) and answers what
//! changed — the new list, or `null` when nothing did, so the adapter writes
//! through the store only when the web code wrote. The stored records keep
//! their form: members in their order, a list the store reads back as it was.
//!
//! * the marks: [`stamp`] (parking), [`marks_of`] (`receiptOf`), [`wire`]
//!   (the sent form: without the marks);
//! * the receipt and the resend loop: remove on receipt ids, count a run, end
//!   the trying, give a deadline, mint receipt ids, the ids a question before
//!   resending asks for, „Erneut senden" for ended entries, the ledger records
//!   a receipt answers;
//! * the scan: which group and which Sendung an entry is (the state row);
//! * 5987e: the give-up („Nicht mehr senden", 4219) of one line — the ended
//!   entries the caller picks go, with the `circle:` ledger records they
//!   waited under; and the resend loop's decisions (`flushReceiptQueue`):
//!   whether the line waits for receipts, whether an entry goes and with
//!   which receipt id, what the line's answer means, and the row's cap;
//! * the start sweep (3460, 3911): drop an entry towards a device that is no
//!   member any more and an invitation the member has answered by writing in
//!   the group, give a deadline to an entry that has none, counted from the
//!   newest stamp it carries.
//!
//! The receipt ids come from members' devices (`pkt_ack`): any JSON, any
//! number of them — they only ever match an id stored here by `===`.
//!
//! It lives in the START module beside `groups` (card 0.134.5): the receipt
//! handler, the start sweep and every flush read and write the queues
//! synchronously from the start on. What the web answers while it runs
//! ([`Ask`]): a fresh receipt id, whether two devices are one account (card
//! 4's delivery index), a group's history (card 3's chat store), a moment's
//! group (the moments' feed, cards module) and `Date.parse` of a stamp in a
//! form other than `toISOString`.

use serde_json::{json, Value};

use super::ask::{Ask, Run};
use super::groups;
use crate::cards::cooking::jsx::{self, to_js_string};
use crate::js::JsObject;
use crate::jsv::jv::{num_value, u16s, Jv};
use crate::jsv::wire::Members;
use crate::transport::delivery::rule::{cleared_by_for, known_kind, quiet_after_for, tries_until_for, ClearRule};
use crate::doors::DeliveryKind;
use crate::viewmodel::{Context, CoreError};

/// The reserved member of the marks.
const MARKS: &str = "_receipt";

/// The receipt a member that does not acknowledge is parked under (`NO_RECEIPT`).
pub const NO_RECEIPT: &str = "no-receipt";

/// Timeline events that go to a device the member list does not name, on purpose.
const BEYOND_THE_LIST: [&str; 2] = ["member_removed", "left"];

/// The queues, by the name the adapter gives (`CIRCLE_SCANS`); 4348d
/// added the area switch (`areas`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Queue {
    Pinboard,
    Bring,
    Food,
    Meal,
    Poll,
    Timetable,
    Cost,
    Budget,
    Points,
    Moment,
    Attachment,
    Timeline,
    Areas,
}

impl Queue {
    pub fn named(s: &str) -> Option<Queue> {
        Some(match s {
            "pinboard" => Queue::Pinboard,
            "bring" => Queue::Bring,
            "food" => Queue::Food,
            "meal" => Queue::Meal,
            "poll" => Queue::Poll,
            "timetable" => Queue::Timetable,
            "cost" => Queue::Cost,
            "budget" => Queue::Budget,
            "points" => Queue::Points,
            "moment" => Queue::Moment,
            "attachment" => Queue::Attachment,
            "timeline" => Queue::Timeline,
            "areas" => Queue::Areas,
            _ => return None,
        })
    }

    /// The row the queue's entries travel on (`CircleReceiptKind`).
    pub fn kind(self) -> DeliveryKind {
        let name = match self {
            Queue::Moment => "group-moment",
            Queue::Timeline => "group-timeline",
            Queue::Meal => "meal-suggestion",
            Queue::Areas => "group-area-switch",
            _ => "group-area",
        };
        known_kind(Some(name)).expect("the circle rows stand in the delivery table")
    }
}

#[derive(Debug, Clone)]
pub enum ReceiptsQuery {
    /// `stampReceipt(item, kind, ack, sending)` at `now`.
    Stamp { item: String, kind: String, ack: Option<String>, sending: Option<String>, now: f64 },
    /// `receiptOf(item)`.
    Marks { item: Option<String> },
    /// `withoutReceipt(item)`.
    Wire { item: String },
    /// `removeByAckIds`.
    Remove { items: String, ack_ids: String },
    /// `bumpAttempts`, with whether the row's cap is reached.
    Bump { items: String, ack_id: String, kind: String },
    /// `endTrying`.
    End { items: String, ack_id: String, until: f64 },
    /// `ensureDeadlines`.
    Deadlines { items: String, kind: String, now: f64 },
    /// `ensureReceiptIds` (fresh ids asked from the web).
    Mint { items: String, answers: Option<Value> },
    /// `askIds`.
    AskIds { items: String },
    /// `reopenEnded`: the caller's pick is asked for each ended entry — of
    /// the entry itself, or (`by` a queue) of its group and Sendung.
    Reopen { items: String, kind: String, by: Option<Queue>, now: f64, answers: Option<Value> },
    /// `sendingsAnsweredBy` (the adapter adds the line's target).
    Answered { items: String, ack_ids: String },
    /// The scan of one queue on one line: group, Sendung and deadline per entry.
    Scan { queue: Queue, items: String, answers: Option<Value> },
    /// The start sweep of one queue on one line towards `target` (3460, 3911).
    Sweep { queue: Queue, items: String, target: String, now: f64, answers: Option<Value> },
    /// `newestStampOf(item)`.
    NewestStamp { item: String, answers: Option<Value> },
    /// `settleGroupInviteHeardFrom`'s cut on one line: drop my invitations into `groupId`.
    DropInvites { items: String, group_id: String },
    /// 5987e: the give-up of one line (`dropEndedCircleEntries`): the caller's
    /// pick is asked for each ended entry with its group, Sendung and place.
    Drop { queue: Queue, items: String, now: f64, answers: Option<Value> },
    /// 5987e: does the resend loop wait for receipts on this line?
    FlushWaits { kind: String, acknowledges: bool },
    /// 5987e: one entry of the resend loop at `now`.
    FlushEntry { waits: bool, item: String, now: f64 },
    /// 5987e: what the line's answer to one sent entry means.
    FlushAfter { sent: Option<Value>, ob: Option<Value> },
    /// 5987e: a run count at the row's cap — the trying ends.
    FlushEnds { kind: String, attempts: Option<Value> },
}

fn queue(m: &mut Members) -> Result<Queue, String> {
    let s = m.string("queue")?;
    Queue::named(&s).ok_or_else(|| format!("receipts: unknown queue `{s}`"))
}

impl ReceiptsQuery {
    pub fn parse(v: Value) -> Result<ReceiptsQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "receipts question")?;
        let answers = m.value("answers");
        let q = match q.as_str() {
            "stamp" => ReceiptsQuery::Stamp {
                item: m.string("item")?,
                kind: m.string("kind")?,
                ack: m.opt_string("ack")?,
                sending: m.opt_string("sending")?,
                now: m.number("now")?,
            },
            "marks" => ReceiptsQuery::Marks { item: m.opt_string("item")? },
            "wire" => ReceiptsQuery::Wire { item: m.string("item")? },
            "remove" => ReceiptsQuery::Remove { items: m.string("items")?, ack_ids: m.string("ackIds")? },
            "bump" => ReceiptsQuery::Bump { items: m.string("items")?, ack_id: m.string("ackId")?, kind: m.string("kind")? },
            "end" => ReceiptsQuery::End { items: m.string("items")?, ack_id: m.string("ackId")?, until: m.number("until")? },
            "deadlines" => ReceiptsQuery::Deadlines { items: m.string("items")?, kind: m.string("kind")?, now: m.number("now")? },
            "mint" => ReceiptsQuery::Mint { items: m.string("items")?, answers },
            "askIds" => ReceiptsQuery::AskIds { items: m.string("items")? },
            "reopen" => ReceiptsQuery::Reopen {
                items: m.string("items")?,
                kind: m.string("kind")?,
                by: match m.opt_string("by")? {
                    None => None,
                    Some(q) => Some(Queue::named(&q).ok_or_else(|| format!("receipts: unknown queue `{q}`"))?),
                },
                now: m.number("now")?,
                answers,
            },
            "answered" => ReceiptsQuery::Answered { items: m.string("items")?, ack_ids: m.string("ackIds")? },
            "scan" => ReceiptsQuery::Scan { queue: queue(&mut m)?, items: m.string("items")?, answers },
            "sweep" => ReceiptsQuery::Sweep { queue: queue(&mut m)?, items: m.string("items")?, target: m.string("target")?, now: m.number("now")?, answers },
            "newestStamp" => ReceiptsQuery::NewestStamp { item: m.string("item")?, answers },
            "dropInvites" => ReceiptsQuery::DropInvites { items: m.string("items")?, group_id: m.string("groupId")? },
            "drop" => ReceiptsQuery::Drop { queue: queue(&mut m)?, items: m.string("items")?, now: m.number("now")?, answers },
            "flushWaits" => ReceiptsQuery::FlushWaits { kind: m.string("kind")?, acknowledges: m.bool("acknowledges")? },
            "flushEntry" => ReceiptsQuery::FlushEntry { waits: m.bool("waits")?, item: m.string("item")?, now: m.number("now")? },
            "flushAfter" => ReceiptsQuery::FlushAfter { sent: m.value("sent"), ob: m.value("ob") },
            "flushEnds" => ReceiptsQuery::FlushEnds { kind: m.string("kind")?, attempts: m.value("attempts") },
            other => return Err(format!("receipts question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

fn kind_of(name: &str) -> Result<DeliveryKind, CoreError> {
    match known_kind(Some(name)) {
        // 4349: the chat signals wait for their receipt with the same marks (`chat-signals.ts`).
        Some(
            k @ (DeliveryKind::GroupArea
            | DeliveryKind::GroupMoment
            | DeliveryKind::GroupTimeline
            | DeliveryKind::MealSuggestion
            | DeliveryKind::GroupAreaSwitch
            | DeliveryKind::MessageEdit
            | DeliveryKind::MessageDelete
            | DeliveryKind::ChatClear
            | DeliveryKind::HistoryRestoreAsk
            | DeliveryKind::HistoryRestoreGrant
            | DeliveryKind::CalendarResync
            | DeliveryKind::Booking
            | DeliveryKind::Absence
            | DeliveryKind::RoomTask
            | DeliveryKind::RoomTaskRevoke
            | DeliveryKind::ShoppingList
            | DeliveryKind::PocketMoney
            | DeliveryKind::FamilyRound
            | DeliveryKind::NestInvite
            | DeliveryKind::NestInviteAnswer
            | DeliveryKind::HousePoints
            | DeliveryKind::HouseChat),
        ) => Ok(k),
        _ => Err(CoreError::Format(format!("receipts: `{name}` is no circle receipt row"))),
    }
}

fn parse(text: &str) -> Result<Jv, CoreError> {
    Jv::parse(text).ok_or_else(|| CoreError::Format("receipts: no JSON".into()))
}

/// A queue's list as the adapter handed it (its loader's answer, always a list).
fn list(text: &str) -> Result<Vec<Jv>, CoreError> {
    match parse(text)? {
        Jv::Arr(a) => Ok(a),
        _ => Err(CoreError::Format("receipts: a queue is a list".into())),
    }
}

/// The receipt ids of a `pkt_ack` — whatever the member sent, as a list.
fn ids(text: &str) -> Result<Vec<Jv>, CoreError> {
    list(text)
}

/// `new Set(ids).has(id)` for a stored id (SameValueZero; JSON has no NaN).
fn has(ids: &[Jv], id: &Jv) -> bool {
    ids.iter().any(|x| x.strict_eq(id))
}

fn listed(items: Vec<Jv>) -> Value {
    Value::String(Jv::Arr(items).text())
}

/// `receiptOf(item)`: the marks when they are an object (an array too —
/// `typeof [] === "object"`), else none.
pub fn marks_of(item: &Jv) -> Option<Jv> {
    match item.get(MARKS) {
        Some(r @ (Jv::Obj(_) | Jv::Arr(_))) => Some(r.clone()),
        _ => None,
    }
}

/// `{...receiptOf(item)}`.
fn marks_spread(item: &Jv) -> JsObject<Jv> {
    marks_of(item).map(|r| r.spread()).unwrap_or_default()
}

/// `{...item, _receipt: r}`.
fn with_marks(item: &Jv, r: JsObject<Jv>) -> Jv {
    let mut o = item.spread();
    o.set(MARKS, Jv::Obj(r));
    Jv::Obj(o)
}

/// A member of the marks (`receiptOf(item).k`).
fn mark<'a>(item: &'a Jv, k: &str) -> Option<&'a Jv> {
    match item.get(MARKS) {
        Some(Jv::Obj(r)) => r.get(k),
        _ => None,
    }
}

/// `typeof t === "number" && Number.isFinite(t)`.
fn finite(t: Option<&Jv>) -> Option<f64> {
    match t {
        Some(Jv::Num(n)) if n.is_finite() => Some(*n),
        _ => None,
    }
}

/// `tryingEnded(t, now)`: a deadline that is no finite number has not ended.
fn ended(t: Option<&Jv>, now: f64) -> bool {
    finite(t).is_some_and(|t| now >= t)
}

/// `triesUntilFor(kind, from)`: `from + afterMs`, `None` when the row does not wait.
fn tries_until(kind: DeliveryKind, from: f64) -> Option<f64> {
    tries_until_for(kind, 0).map(|after| from + after as f64)
}

/// `stampReceipt(item, kind, ack, sending)`.
pub fn stamp(item: &Jv, kind: DeliveryKind, ack: Option<&Jv>, sending: Option<&Jv>, now: f64) -> Jv {
    let mut r = JsObject::new();
    if let Some(a @ Jv::Str(s)) = ack {
        if !s.is_empty() {
            r.set("ackId", a.clone());
        }
    }
    if let Some(s) = sending.filter(|s| s.truthy()) {
        r.set("sending", s.clone());
    }
    if let Some(until) = tries_until(kind, now) {
        r.set("triesUntil", Jv::Num(until));
    }
    with_marks(item, r)
}

/// `withoutReceipt(item)`: the entry as it goes on the wire.
pub fn wire(item: &Jv) -> Jv {
    let mut o = item.spread();
    o.remove(MARKS);
    Jv::Obj(o)
}

/// `(r.attempts ?? 0) + 1` with JavaScript's `+`: a text counter is joined.
fn plus_one(v: Option<&Jv>) -> Jv {
    match v {
        None | Some(Jv::Null) => Jv::Num(1.0),
        Some(Jv::Num(n)) => Jv::Num(n + 1.0),
        Some(Jv::Bool(b)) => Jv::Num(*b as u8 as f64 + 1.0),
        Some(Jv::Str(s)) => {
            let mut t = s.clone();
            t.push(b'1' as u16);
            Jv::Str(t)
        }
        Some(other) => {
            let mut t = to_js_string(Some(other));
            t.push(b'1' as u16);
            Jv::Str(t)
        }
    }
}

/// `n >= cap` for a counter `n` of any JSON value (`NaN` is never ≥).
fn reaches(n: &Jv, cap: f64) -> bool {
    let x = match n {
        Jv::Num(x) => *x,
        Jv::Bool(b) => *b as u8 as f64,
        Jv::Null => 0.0,
        other => crate::js::js_number(&Value::String(crate::jsv::jv::lossy(&to_js_string(Some(other))))),
    };
    x >= cap
}

/// The receipt run's `map`: change the marks of every entry stored under
/// `ack_id`; `None` when none is.
fn map_marks(items: &[Jv], ack_id: &str, f: impl Fn(JsObject<Jv>) -> JsObject<Jv>) -> Option<(Vec<Jv>, JsObject<Jv>)> {
    let want = Jv::s(ack_id);
    let mut hit = None;
    let next = items
        .iter()
        .map(|item| {
            if !mark(item, "ackId").is_some_and(|id| id.strict_eq(&want)) {
                return item.clone();
            }
            let r = f(marks_spread(item));
            hit = Some(r.clone());
            with_marks(item, r)
        })
        .collect();
    hit.map(|h| (next, h))
}

pub fn remove(items: Vec<Jv>, ack_ids: &[Jv]) -> (Option<Vec<Jv>>, usize) {
    if ack_ids.is_empty() {
        return (None, 0);
    }
    let before = items.len();
    let keep: Vec<Jv> = items
        .into_iter()
        .filter(|item| !mark(item, "ackId").is_some_and(|id| id.truthy() && has(ack_ids, id)))
        .collect();
    if keep.len() == before {
        return (None, 0);
    }
    let n = before - keep.len();
    (Some(keep), n)
}

fn deadlines(items: &[Jv], kind: DeliveryKind, now: f64) -> Option<Vec<Jv>> {
    let until = tries_until(kind, now)?;
    let mut changed = false;
    let next = items
        .iter()
        .map(|item| {
            if finite(mark(item, "triesUntil")).is_some() {
                return item.clone();
            }
            changed = true;
            let mut r = marks_spread(item);
            r.set("triesUntil", Jv::Num(until));
            with_marks(item, r)
        })
        .collect();
    changed.then_some(next)
}

/// `ensureReceiptIds`: an id for every entry without one; the positions minted.
fn mint(items: &[Jv], ask: &mut Ask) -> (Vec<Jv>, Vec<usize>) {
    let mut minted = Vec::new();
    let next = items
        .iter()
        .enumerate()
        .map(|(i, item)| {
            if mark(item, "ackId").is_some_and(Jv::truthy) {
                return item.clone();
            }
            let id = ask.ack_id(minted.len()).unwrap_or(Jv::Null);
            minted.push(i);
            let mut r = marks_spread(item);
            r.set("ackId", id);
            with_marks(item, r)
        })
        .collect();
    (next, minted)
}

fn ask_ids(items: &[Jv]) -> Vec<Value> {
    items.iter().filter_map(|item| mark(item, "ackId").filter(|id| id.truthy()).map(Jv::to_value)).collect()
}

fn reopen(items: &[Jv], kind: DeliveryKind, by: Option<Queue>, now: f64, ask: &mut Ask) -> Result<(Vec<Jv>, usize), CoreError> {
    let until = tries_until(kind, now);
    let mut n = 0;
    let mut next = Vec::with_capacity(items.len());
    for (i, item) in items.iter().enumerate() {
        // The pick is asked only for an entry whose trying ended (`!tryingEnded(…) || !pick(item)`).
        let picked = ended(mark(item, "triesUntil"), now)
            && match by {
                None => ask.pick_item(i),
                Some(q) => {
                    let group = group_of(q, item, ask)?;
                    let key = key_of(q, item)?;
                    ask.pick(group.as_ref(), &key)
                }
            };
        if !picked {
            next.push(item.clone());
            continue;
        }
        n += 1;
        let mut r = marks_spread(item);
        r.set("attempts", Jv::Num(0.0));
        match until {
            Some(u) => r.set("triesUntil", Jv::Num(u)),
            None => {
                r.remove("triesUntil");
            }
        }
        next.push(with_marks(item, r));
    }
    Ok((next, n))
}

fn answered(items: &[Jv], ack_ids: &[Jv]) -> Vec<Value> {
    if ack_ids.is_empty() {
        return Vec::new();
    }
    items
        .iter()
        .filter_map(|item| {
            let sending = mark(item, "sending").filter(|s| s.truthy())?;
            let id = mark(item, "ackId").filter(|id| id.truthy() && has(ack_ids, id))?;
            Some(json!({ "sending": sending.to_value(), "receipt": id.to_value() }))
        })
        .collect()
}

// ── the scan: which group, which Sendung ────────────────────────────────────

/// `v.k` where JavaScript throws on `null`/`undefined`.
fn prop<'a>(v: Option<&'a Jv>, k: &str) -> Result<Option<&'a Jv>, CoreError> {
    jsx::prop(v, k)
}

/// `v?.k`.
fn chain<'a>(v: Option<&'a Jv>, k: &str) -> Option<&'a Jv> {
    match v {
        None | Some(Jv::Null) => None,
        Some(x) => x.get(k),
    }
}

/// `v || null`.
fn or_null(v: Option<&Jv>) -> Option<Jv> {
    v.filter(|x| x.truthy()).cloned()
}

fn text(parts: &[&[u16]]) -> Jv {
    Jv::Str(parts.concat())
}

/// `circleSending(object, id)`: `circle:<object>:<id>`.
fn sending_key(object: &str, id: Option<&Jv>) -> Jv {
    text(&[&u16s(&format!("circle:{object}:")), &to_js_string(id)])
}

fn tagged(tag: &str, v: Option<&Jv>) -> Jv {
    text(&[&u16s(tag), &to_js_string(v)])
}

/// `groupOf(item, momentGroup)` of the queue's scan.
pub fn group_of(q: Queue, item: &Jv, ask: &mut Ask) -> Result<Option<Jv>, CoreError> {
    let it = Some(item);
    Ok(match q {
        Queue::Pinboard | Queue::Bring | Queue::Food | Queue::Poll | Queue::Timetable | Queue::Areas | Queue::Points => or_null(prop(it, "groupId")?),
        Queue::Meal => None,
        Queue::Cost | Queue::Budget => or_null(chain(prop(it, "item")?, "groupId")),
        Queue::Moment => {
            let kind = prop(it, "kind")?;
            let own = if kind.is_some_and(|k| k.is_str("post")) {
                chain(prop(it, "moment")?, "groupId")
            } else if kind.is_some_and(|k| k.is_str("revoke")) {
                prop(it, "groupId")?
            } else {
                None
            };
            match or_null(own) {
                Some(g) => Some(g),
                None => or_null(ask.moment_group(prop(it, "momentId")?).as_ref()),
            }
        }
        Queue::Attachment => {
            if prop(it, "scope")?.is_some_and(|s| s.is_str("task")) {
                None
            } else {
                or_null(prop(it, "groupId")?)
            }
        }
        Queue::Timeline => or_null(chain(prop(it, "evt")?, "groupId")),
    })
}

/// `keyOf(item)` of the queue's scan: the Sendung across its targets.
pub fn key_of(q: Queue, item: &Jv) -> Result<Jv, CoreError> {
    let it = Some(item);
    Ok(match q {
        Queue::Pinboard => sending_key("pinboard", prop(it, "id")?),
        Queue::Bring => sending_key("bring", prop(it, "id")?),
        Queue::Food => sending_key("food", prop(it, "id")?),
        Queue::Meal => tagged("meal-suggestion:", prop(it, "id")?),
        Queue::Poll => sending_key("poll", prop(it, "id")?),
        Queue::Timetable => sending_key("timetable", prop(it, "id")?),
        // `p.item?.id ?? ""`
        Queue::Cost => {
            let id = chain(prop(it, "item")?, "id").filter(|v| !matches!(v, Jv::Null)).cloned().unwrap_or(Jv::s(""));
            sending_key("cost", Some(&id))
        }
        Queue::Budget => sending_key("budget", Some(&budget_slot(item)?)),
        // `{groupId, kind, id}`: one record of the points (6791f).
        Queue::Points => sending_key("points", Some(&text(&[&to_js_string(prop(it, "kind")?), &u16s(":"), &to_js_string(prop(it, "id")?)]))),
        Queue::Moment => {
            let kind = prop(it, "kind")?;
            if kind.is_some_and(|k| k.is_str("post")) {
                sending_key("moment", prop(it, "momentId")?)
            } else if kind.is_some_and(|k| k.is_str("react")) {
                tagged("moment-react:", prop(it, "momentId")?)
            } else if kind.is_some_and(|k| k.is_str("comment")) {
                tagged("moment-comment:", prop(prop(prop(it, "msg")?, "comment")?, "id")?)
            } else {
                tagged("moment-revoke:", prop(it, "momentId")?)
            }
        }
        Queue::Attachment => tagged("attachment:", prop(it, "attachmentId")?),
        Queue::Timeline => tagged("timeline:", prop(it, "key")?),
        // 4348d: one switch record per group — the newest stands for the group.
        Queue::Areas => tagged("areas:", prop(it, "groupId")?),
    })
}

/// `budgetSendingKey(p)`: `c:<group>:<member>` for a config, `e:<id>` for an entry.
fn budget_slot(p: &Jv) -> Result<Jv, CoreError> {
    let it = Some(p);
    let item = prop(it, "item")?;
    Ok(if prop(it, "kind")?.is_some_and(|k| k.is_str("config")) {
        let g = to_js_string(prop(item, "groupId")?);
        let m = to_js_string(prop(item, "memberDeviceId")?);
        text(&[&u16s("c:"), &g, &u16s(":"), &m])
    } else {
        text(&[&u16s("e:"), &to_js_string(prop(item, "id")?)])
    })
}

fn scan(q: Queue, items: &[Jv], ask: &mut Ask) -> Result<Vec<Value>, CoreError> {
    let mut out = Vec::with_capacity(items.len());
    for item in items {
        let group = group_of(q, item, ask)?;
        let key = key_of(q, item)?;
        let mut row = json!({ "groupId": group.map(|g| g.to_value()).unwrap_or(Value::Null), "key": key.to_value() });
        if let Some(t) = mark(item, "triesUntil") {
            row["triesUntil"] = t.to_value();
        }
        out.push(row);
    }
    Ok(out)
}

// ── the start sweep (3460, 3911) ────────────────────────────────────────────

/// `newestStampOf(item)`: the newest stamp on the entry or one level down
/// (`ts` and members ending in `At`, strings `Date.parse` reads).
pub fn newest_stamp(item: &Jv, ask: &mut Ask) -> Option<f64> {
    fn look(o: &Jv, depth: u8, ask: &mut Ask, newest: &mut Option<f64>) {
        let Jv::Obj(o) = o else { return };
        for (k, v) in o.iter() {
            if k == MARKS {
                continue;
            }
            match v {
                Jv::Str(s) if k == "ts" || k.ends_with("At") => {
                    if let Some(t) = ask.date_parse(s).filter(|t| t.is_finite()) {
                        *newest = Some(newest.map_or(t, |n| n.max(t)));
                    }
                }
                Jv::Obj(_) | Jv::Arr(_) if depth > 0 => look(v, depth - 1, ask, newest),
                _ => {}
            }
        }
    }
    let mut newest = None;
    look(item, 1, ask, &mut newest);
    newest
}

/// `targetDevice(target)`: the device before a further identity's mark.
fn target_device(target: &str) -> &str {
    target.split_once('@').map_or(target, |(d, _)| d)
}

/// `invitationOf(item)?.groupId`: the group of my waiting invitation.
fn invitation_group(item: &Jv) -> Result<Option<Jv>, CoreError> {
    let evt = prop(Some(item), "evt")?;
    if !chain(evt, "action").is_some_and(|a| a.is_str("group_announce")) {
        return Ok(None);
    }
    Ok(chain(evt, "groupId").filter(|g| g.truthy()).cloned())
}

/// `invitationOf(item)`: my waiting invitation into a group, and when it was
/// built (`+Infinity` when its stamp does not read).
fn invitation_of(item: &Jv, ask: &mut Ask) -> Result<Option<(Jv, f64)>, CoreError> {
    let Some(group) = invitation_group(item)? else { return Ok(None) };
    let built = match chain(item.get("evt"), "ts") {
        Some(Jv::Str(s)) => ask.date_parse(s),
        _ => None,
    };
    Ok(Some((group, built.filter(|t| t.is_finite()).unwrap_or(f64::INFINITY))))
}

/// The member devices of a group as this device holds them (`membersOf`):
/// `None` when it holds no group or no list — it cannot say who is in.
fn members_of(cx: &Context, group: &Jv) -> Result<Option<Vec<Jv>>, CoreError> {
    // `loadGroupMeta(id)` sends the id across as a text — anything else was refused there.
    let Jv::Str(id) = group else { return Err(CoreError::Format("receipts: a group id is no text".into())) };
    let id = crate::jsv::jv::lossy(id);
    let meta = groups::get(&groups::meta_all(cx), &id)?;
    if !meta.is_some_and(|m| m.truthy()) {
        return Ok(None);
    }
    let mut ids = Vec::new();
    for m in groups::load_members(cx, &id)? {
        if let Some(d) = prop(Some(&m), "deviceId")?.filter(|d| d.truthy()) {
            ids.push(d.clone());
        }
    }
    Ok((!ids.is_empty()).then_some(ids))
}

/// 3911: the newest moment a device of this person wrote into the group, as
/// the history holds it.
fn last_word(words: &[Jv], device: &Jv, ask: &mut Ask) -> Result<Option<f64>, CoreError> {
    let mut newest: Option<f64> = None;
    for m in words {
        let w = Some(m);
        if !prop(w, "sender")?.is_some_and(|s| s.is_str("them")) {
            continue;
        }
        let Some(from) = prop(w, "senderDeviceId")?.filter(|d| d.truthy()) else { continue };
        let Some(Jv::Num(at)) = prop(w, "at")? else { continue };
        if !from.strict_eq(device) && !ask.delivery_same_account(Some(from), Some(device)) {
            continue;
        }
        newest = Some(newest.map_or(*at, |n| n.max(*at)));
    }
    Ok(newest)
}

/// The start sweep's `keep(entry)`.
fn keep(cx: &Context, q: Queue, item: &Jv, group: Option<&Jv>, target: &str, ask: &mut Ask) -> Result<bool, CoreError> {
    let Some(group) = group.filter(|g| g.truthy()) else { return Ok(true) };
    if q == Queue::Timeline {
        let action = chain(prop(Some(item), "evt")?, "action");
        if action.is_some_and(|a| BEYOND_THE_LIST.iter().any(|b| a.is_str(b))) {
            return Ok(true);
        }
    }
    let Some(list) = members_of(cx, group)? else { return Ok(true) };
    let device = Jv::s(target_device(target));
    if !list.iter().any(|m| m.strict_eq(&device)) && !list.iter().any(|m| ask.delivery_same_account(Some(m), Some(&device))) {
        return Ok(false);
    }
    // 3911: a member who wrote in the group after my invitation was built is in.
    let Some((g, built)) = (if q == Queue::Timeline { invitation_of(item, ask)? } else { None }) else { return Ok(true) };
    let words = ask.group_words(Some(&g));
    Ok(match last_word(&words, &device, ask)? {
        None => true,
        Some(spoke) => spoke < built,
    })
}

/// One line's start sweep: what the keep rule refuses goes, what lies
/// without a deadline gets its deadline from its newest stamp (never later
/// than `now`).
fn sweep(cx: &Context, q: Queue, items: &[Jv], target: &str, now: f64, ask: &mut Ask) -> Result<(Option<Vec<Jv>>, usize, usize), CoreError> {
    let kind = q.kind();
    let (mut removed, mut stamped) = (0, 0);
    let mut next = Vec::with_capacity(items.len());
    for item in items {
        let group = group_of(q, item, ask)?;
        if !keep(cx, q, item, group.as_ref(), target, ask)? {
            removed += 1;
            continue;
        }
        if finite(mark(item, "triesUntil")).is_some() {
            next.push(item.clone());
            continue;
        }
        let from = newest_stamp(item, ask).unwrap_or(now).min(now);
        match tries_until(kind, from) {
            None => next.push(item.clone()),
            Some(until) => {
                stamped += 1;
                let mut r = marks_spread(item);
                r.set("triesUntil", Jv::Num(until));
                next.push(with_marks(item, r));
            }
        }
    }
    Ok(((removed + stamped > 0).then_some(next), removed, stamped))
}

/// 3911: drop my invitations into `group` from one line's timeline queue.
fn drop_invites(items: Vec<Jv>, group: &str) -> Result<(Option<Vec<Jv>>, usize), CoreError> {
    let want = Jv::s(group);
    let before = items.len();
    let mut keep = Vec::with_capacity(before);
    for item in items {
        let mine = invitation_group(&item)?.is_some_and(|g| g.strict_eq(&want));
        if !mine {
            keep.push(item);
        }
    }
    let n = before - keep.len();
    Ok(((n > 0).then_some(keep), n))
}

/// 5987e: the give-up of one line — every ended entry the caller picks goes;
/// the `circle:` records they waited under, each once, in their order. The
/// scan runs whole before the first pick, so a pick never sees a stand-in group.
fn drop_ended(q: Queue, items: &[Jv], now: f64, ask: &mut Ask) -> Run<(Vec<Jv>, Vec<Jv>)> {
    let mut rows = Vec::with_capacity(items.len());
    for item in items {
        rows.push((group_of(q, item, ask)?, key_of(q, item)?));
    }
    ask.check()?;
    let circle = u16s("circle:");
    let (mut keep, mut touched) = (Vec::with_capacity(items.len()), Vec::<Jv>::new());
    for (i, (item, (group, key))) in items.iter().zip(rows).enumerate() {
        if !ended(mark(item, "triesUntil"), now) || !ask.pick_drop(group.as_ref(), &key, i) {
            keep.push(item.clone());
            continue;
        }
        if matches!(&key, Jv::Str(k) if k.starts_with(&circle)) && !touched.iter().any(|t| t.strict_eq(&key)) {
            touched.push(key);
        }
    }
    Ok((keep, touched))
}

/// 5987e: the resend loop's entry — `null` when its trying ended, else the
/// receipt id it goes with (only where the line waits for receipts and the
/// entry has one), its marks and its wire form.
fn flush_entry(waits: bool, item: &Jv, now: f64) -> Value {
    if ended(mark(item, "triesUntil"), now) {
        return json!({ "go": false });
    }
    let ob = mark(item, "ackId").filter(|id| waits && id.truthy()).map_or(Value::Null, Jv::to_value);
    let marks = marks_of(item).unwrap_or(Jv::Obj(Jv::obj()));
    json!({ "go": true, "ob": ob, "marks": marks.text(), "wire": wire(item).text() })
}

/// 5987e: the line's answer to one sent entry: not sent on purpose or not
/// yet due — the next; refused — the run stops (order is kept); taken — the
/// count goes up where a receipt clears it, else the entry goes.
fn flush_after(sent: Option<&Jv>, ob: Option<&Jv>) -> &'static str {
    match sent {
        Some(s) if s.is_str("skip") || s.is_str("not-due") => "next",
        Some(s) if s.truthy() => {
            if ob.is_some_and(Jv::truthy) {
                "bump"
            } else {
                "clear"
            }
        }
        _ => "stop",
    }
}

fn changed(items: Option<Vec<Jv>>) -> Value {
    items.map(listed).unwrap_or(Value::Null)
}

fn asked(answers: Option<Value>, run: impl FnOnce(&mut Ask) -> Run<Value>) -> Result<Value, CoreError> {
    let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
    let r = run(&mut ask);
    let r = match r {
        Ok(v) => ask.check().map(|_| v),
        e => e,
    };
    ask.finish(r)
}

pub fn query(cx: &Context, q: ReceiptsQuery) -> Result<Value, CoreError> {
    Ok(match q {
        ReceiptsQuery::Stamp { item, kind, ack, sending, now } => {
            let ack = ack.as_deref().map(parse).transpose()?;
            let sending = sending.as_deref().map(parse).transpose()?;
            json!(stamp(&parse(&item)?, kind_of(&kind)?, ack.as_ref(), sending.as_ref(), now).text())
        }
        ReceiptsQuery::Marks { item } => {
            let item = item.as_deref().map(parse).transpose()?;
            json!(item.as_ref().and_then(marks_of).unwrap_or(Jv::Obj(Jv::obj())).text())
        }
        ReceiptsQuery::Wire { item } => json!(wire(&parse(&item)?).text()),
        ReceiptsQuery::Remove { items, ack_ids } => {
            let (next, n) = remove(list(&items)?, &ids(&ack_ids)?);
            json!({ "items": changed(next), "n": n })
        }
        ReceiptsQuery::Bump { items, ack_id, kind } => {
            let kind = kind_of(&kind)?;
            match map_marks(&list(&items)?, &ack_id, |mut r| {
                let n = plus_one(r.get("attempts"));
                r.set("attempts", n);
                r
            }) {
                None => json!({ "items": null, "attempts": 0, "ends": false }),
                Some((next, hit)) => {
                    let n = hit.get("attempts").cloned().unwrap_or(Jv::Num(0.0));
                    let ends = quiet_after_for(kind).is_some_and(|cap| reaches(&n, cap as f64));
                    json!({ "items": listed(next), "attempts": n.to_value(), "ends": ends })
                }
            }
        }
        ReceiptsQuery::End { items, ack_id, until } => {
            let next = map_marks(&list(&items)?, &ack_id, |mut r| {
                r.set("triesUntil", Jv::Num(until));
                r
            });
            json!({ "items": changed(next.map(|(n, _)| n)) })
        }
        ReceiptsQuery::Deadlines { items, kind, now } => json!({ "items": changed(deadlines(&list(&items)?, kind_of(&kind)?, now)) }),
        ReceiptsQuery::Mint { items, answers } => {
            let items = list(&items)?;
            asked(answers, |ask| {
                let (next, minted) = mint(&items, ask);
                Ok(if minted.is_empty() { json!({ "items": null, "minted": [] }) } else { json!({ "items": listed(next), "minted": minted }) })
            })?
        }
        ReceiptsQuery::AskIds { items } => json!(ask_ids(&list(&items)?)),
        ReceiptsQuery::Reopen { items, kind, by, now, answers } => {
            let (items, kind) = (list(&items)?, kind_of(&kind)?);
            asked(answers, |ask| {
                let (next, n) = reopen(&items, kind, by, now, ask)?;
                Ok(json!({ "items": if n > 0 { listed(next) } else { Value::Null }, "n": n }))
            })?
        }
        ReceiptsQuery::Answered { items, ack_ids } => json!(answered(&list(&items)?, &ids(&ack_ids)?)),
        ReceiptsQuery::Scan { queue, items, answers } => {
            let items = list(&items)?;
            asked(answers, |ask| Ok(json!(scan(queue, &items, ask)?)))?
        }
        ReceiptsQuery::Sweep { queue, items, target, now, answers } => {
            let items = list(&items)?;
            asked(answers, |ask| {
                let (next, removed, stamped) = sweep(cx, queue, &items, &target, now, ask)?;
                Ok(json!({ "items": changed(next), "removed": removed, "stamped": stamped }))
            })?
        }
        ReceiptsQuery::NewestStamp { item, answers } => {
            let item = parse(&item)?;
            asked(answers, |ask| Ok(newest_stamp(&item, ask).map(num_value).unwrap_or(Value::Null)))?
        }
        ReceiptsQuery::DropInvites { items, group_id } => {
            let (next, n) = drop_invites(list(&items)?, &group_id)?;
            json!({ "items": changed(next), "n": n })
        }
        ReceiptsQuery::Drop { queue, items, now, answers } => {
            let items = list(&items)?;
            asked(answers, |ask| {
                let (keep, touched) = drop_ended(queue, &items, now, ask)?;
                let n = items.len() - keep.len();
                Ok(json!({
                    "items": if n > 0 { listed(keep) } else { Value::Null },
                    "n": n,
                    "touched": touched.iter().map(Jv::to_value).collect::<Vec<_>>(),
                }))
            })?
        }
        ReceiptsQuery::FlushWaits { kind, acknowledges } => json!(cleared_by_for(kind_of(&kind)?, acknowledges) == Some(ClearRule::Ack)),
        ReceiptsQuery::FlushEntry { waits, item, now } => flush_entry(waits, &parse(&item)?, now),
        ReceiptsQuery::FlushAfter { sent, ob } => {
            let (sent, ob) = (sent.as_ref().map(Jv::from_value), ob.as_ref().map(Jv::from_value));
            json!(flush_after(sent.as_ref(), ob.as_ref()))
        }
        ReceiptsQuery::FlushEnds { kind, attempts } => {
            let n = attempts.as_ref().map_or(Jv::Null, Jv::from_value);
            json!(quiet_after_for(kind_of(&kind)?).is_some_and(|cap| reaches(&n, cap as f64)))
        }
    })
}
