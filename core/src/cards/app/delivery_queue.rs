//! The travelling queue's face, card 0's part `delivery` (4454u, start
//! module; card 0 0.134.8). The rules are `transport::delivery::order`'s
//! (0.134.2, brought level with the web in 4454q); this hands them to the web
//! adapter `delivery-queue.ts`:
//!
//! * **pure questions** — the target forms (`targetDevice`, `targetSender`,
//!   `orderId`, `roomOfTarget`, `targetOfRoom`), whether an order is a
//!   circle's (`isCircleOrder`), its account-wide count (`attemptsOf`), whether
//!   this device may deliver it (`mayIDeliver`);
//! * **actions** — every writer of the queue, the brake, the introductions,
//!   the pots' receiving side, the held writes and their flush, the roster
//!   introductions (minted with the nonces the platform drew, opened, read
//!   back) — and **the reads too**: like the web's `readOrders`, a read drops
//!   a waiting list whose base moved on, so it goes through here.
//!
//! **Rules of another card come with the question** (0.134.3): which of my
//! identities speaks in a room (`identity`), whether a device is one of mine
//! (`senderIsMine`), whether an order's id carries a deletion note
//! (`tombstoned`) — and the caller's own predicates become lists
//! (`forgetTarget`'s `keep`, `pruneIntros`' `stillConnected`). The device this
//! page is (`me`) comes with every action: the web reads it at every call.
//!
//! Every action answers `{ret, changed, schedule, sync}` as JSON text; orders
//! cross as JSON text, their member order being part of the stored form.

use serde_json::Value;

use crate::doors::DeliveryKind;
use crate::js::{js_num, js_str};
use crate::transport::delivery::contact::ContactMemory;
use crate::transport::delivery::json::{self as dj, js, Json, Obj};
use crate::transport::delivery::order::{self, OrderQueue, OwnIdentities, QueuePlace, QueueSlot, RosterIntros};
use crate::transport::delivery::SyncOut;
use crate::transport::Millis;
use crate::viewmodel::{Context, CoreError};

type O = serde_json::Map<String, Value>;

fn bad(why: &str) -> CoreError {
    CoreError::Format(format!("delivery: {why}"))
}

fn text(o: &O, k: &str) -> Result<String, CoreError> {
    o.get(k).and_then(Value::as_str).map(str::to_string).ok_or_else(|| bad(k))
}

fn opt_text(o: &O, k: &str) -> Result<Option<String>, CoreError> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(t)) => Ok(Some(t.clone())),
        _ => Err(bad(k)),
    }
}

fn num(o: &O, k: &str) -> Result<f64, CoreError> {
    o.get(k).and_then(Value::as_f64).ok_or_else(|| bad(k))
}

fn opt_num(o: &O, k: &str) -> Result<Option<f64>, CoreError> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => v.as_f64().map(Some).ok_or_else(|| bad(k)),
    }
}

fn flag(o: &O, k: &str) -> Result<bool, CoreError> {
    o.get(k).and_then(Value::as_bool).ok_or_else(|| bad(k))
}

fn texts(o: &O, k: &str) -> Result<Vec<String>, CoreError> {
    o.get(k).and_then(Value::as_array).ok_or_else(|| bad(k))?.iter().map(|v| v.as_str().map(str::to_string).ok_or_else(|| bad(k))).collect()
}

fn only(o: &O, members: &[&str]) -> Result<(), CoreError> {
    match o.keys().find(|k| *k != "q" && *k != "op" && !members.contains(&k.as_str())) {
        Some(extra) => Err(bad(&format!("unknown member {extra}"))),
        None => Ok(()),
    }
}

/// A JSON text handed in (a member order the stored form keeps).
fn parsed(o: &O, k: &str) -> Result<Json, CoreError> {
    js::parse(&text(o, k)?).ok_or_else(|| bad(k))
}

fn obj(o: &O, k: &str) -> Result<Obj, CoreError> {
    dj::obj_of(&parsed(o, k)?).ok_or_else(|| bad(k))
}

fn kind_of(o: &O) -> Result<Option<DeliveryKind>, CoreError> {
    Ok(opt_text(o, "kind")?.and_then(|k| DeliveryKind::from_wire(&k)))
}

fn list_text(list: &[Obj]) -> String {
    dj::stringify_list(list)
}

fn strs_text(xs: &[String]) -> String {
    format!("[{}]", xs.iter().map(|x| js_str(x)).collect::<Vec<_>>().join(","))
}

/// The other cards' answers about my identities, as the question brought them.
struct Answers {
    identity: Option<String>,
    sender_is_mine: bool,
}

impl OwnIdentities for Answers {
    fn device_for_room(&self, _room: &str) -> Option<String> {
        self.identity.clone()
    }
    fn has_device(&self, _device_id: &str) -> bool {
        self.sender_is_mine
    }
}

/// A pure question about targets and orders.
pub fn query(q: &str, o: &O) -> Result<Option<String>, CoreError> {
    Ok(Some(match q {
        "targetDevice" => {
            only(o, &["target"])?;
            js_str(order::target_device(&text(o, "target")?))
        }
        "targetSender" => {
            only(o, &["target"])?;
            order::target_sender(&text(o, "target")?).map_or_else(|| "null".to_string(), js_str)
        }
        "orderId" => {
            only(o, &["target", "receipt"])?;
            js_str(&order::order_id(&text(o, "target")?, &text(o, "receipt")?))
        }
        "roomOfTarget" => {
            only(o, &["me", "target"])?;
            order::room_of_target(&text(o, "me")?, &text(o, "target")?).map_or_else(|| "null".to_string(), |r| js_str(&r))
        }
        "targetOfRoom" => {
            only(o, &["me", "room", "identity"])?;
            let ids = Answers { identity: opt_text(o, "identity")?, sender_is_mine: false };
            order::target_of_room(&text(o, "me")?, &text(o, "room")?, &ids).map_or_else(|| "null".to_string(), |t| js_str(&t))
        }
        "isCircleOrder" => {
            only(o, &["order"])?;
            order::is_circle_order(&obj(o, "order")?).to_string()
        }
        "attemptsOf" => {
            only(o, &["order"])?;
            order::attempts_of(&obj(o, "order")?).to_string()
        }
        _ => return Ok(None),
    }))
}

fn done(q: &mut OrderQueue, ret: String) -> String {
    let changed = q.take_changes();
    let schedule = q.take_schedule();
    let sync: Vec<String> = q
        .take_sync()
        .into_iter()
        .map(|s| match s {
            SyncOut::Upsert { pot, value } => format!("{{\"op\":\"upsert\",\"pot\":{},\"value\":{}}}", js_str(pot), js::stringify(&value)),
            SyncOut::Remove { pot, id } => format!("{{\"op\":\"remove\",\"pot\":{},\"id\":{}}}", js_str(pot), js_str(&id)),
        })
        .collect();
    format!("{{\"ret\":{ret},\"changed\":{changed},\"schedule\":{schedule},\"sync\":[{}]}}", sync.join(","))
}

fn slots(o: &O) -> Result<Vec<QueueSlot>, CoreError> {
    slots_of(&parsed(o, "slots")?)
}

fn slots_of(v: &Json) -> Result<Vec<QueueSlot>, CoreError> {
    let Json::Arr(list) = v else { return Err(bad("slots")) };
    list.iter()
        .map(|s| {
            Ok(QueueSlot {
                receipt: s.field("receipt").and_then(Json::str).unwrap_or("").to_string(),
                fresh: matches!(s.field("fresh"), Some(Json::Bool(true))),
                kind: s.field("kind").and_then(Json::str).and_then(DeliveryKind::from_wire),
                order: s.field("order").cloned().unwrap_or(Json::Null),
                tries_until: s.field("triesUntil").and_then(Json::num),
                attempts: s.field("attempts").and_then(Json::num).unwrap_or(0.0),
            })
        })
        .collect()
}

/// 5309: the lines of `qPlaceMany` — `[{target, family, queue, slots, shelfHolds}]`.
fn places(o: &O) -> Result<Vec<QueuePlace>, CoreError> {
    let Json::Arr(list) = parsed(o, "places")? else { return Err(bad("places")) };
    list.iter()
        .map(|p| {
            let t = |k: &str| p.field(k).and_then(Json::str).map(str::to_string).ok_or_else(|| bad(k));
            Ok(QueuePlace {
                target: t("target")?,
                family: t("family")?,
                queue: t("queue")?,
                slots: slots_of(p.field("slots").ok_or_else(|| bad("slots"))?)?,
                shelf_holds: matches!(p.field("shelfHolds"), Some(Json::Bool(true))),
            })
        })
        .collect()
}

/// 6863: the target answered my ask with „not here“ for this order's receipt
/// id (a text's own, a task's and an appointment's `ackId`) just now.
fn lifts_brake(order: &Obj, contact: &ContactMemory, now: Millis) -> bool {
    if !matches!(dj::get_str(order, "family"), Some("text" | "task" | "calendar")) {
        return false;
    }
    let device = order::target_device(dj::get_str(order, "target").unwrap_or(""));
    let ack = dj::get(order, "order").and_then(|p| p.field("ackId")).and_then(Json::str);
    [dj::get_str(order, "receipt"), ack].into_iter().flatten().any(|id| contact.said_missing(device, id, now))
}

/// An action on the queue; `None` when `op` is none of the queue's.
pub fn act(q: &mut OrderQueue, rosters: &mut RosterIntros, contact: &ContactMemory, cx: &Context, op: &str, o: &O) -> Result<Option<String>, CoreError> {
    let store = &*cx.store;
    // The device this page is now (`myDeviceId()`), with every action of the queue.
    let me = |o: &O| -> Result<String, CoreError> { text(o, "me") };
    let now = |o: &O| -> Result<Millis, CoreError> { Ok(num(o, "now")? as Millis) };
    let ret = match op {
        "qAll" => {
            only(o, &["me"])?;
            q.set_me(&me(o)?);
            list_text(&q.all(store))
        }
        "qLoad" => {
            only(o, &["me", "target"])?;
            q.set_me(&me(o)?);
            list_text(&q.load_orders(store, &text(o, "target")?))
        }
        "qLoadOf" => {
            only(o, &["me", "target", "family"])?;
            q.set_me(&me(o)?);
            list_text(&q.load_orders_of(store, &text(o, "target")?, &text(o, "family")?))
        }
        "qOfFamily" => {
            only(o, &["me", "family"])?;
            q.set_me(&me(o)?);
            list_text(&q.load_orders_of_family(store, &text(o, "family")?))
        }
        "qTargets" => {
            only(o, &["me"])?;
            q.set_me(&me(o)?);
            strs_text(&q.targets_with_orders(store))
        }
        "qRoomsOf" => {
            only(o, &["me", "family"])?;
            q.set_me(&me(o)?);
            strs_text(&q.rooms_with_orders_of(store, &text(o, "family")?))
        }
        "qQueueOrders" => {
            only(o, &["me", "target", "family", "queue"])?;
            q.set_me(&me(o)?);
            list_text(&q.load_queue_orders(store, &text(o, "target")?, &text(o, "family")?, &text(o, "queue")?))
        }
        "qQueueOrdersMany" => {
            // 5309: one queue's orders on many lines — one read for a post into a whole group.
            only(o, &["me", "targets", "family", "queue"])?;
            q.set_me(&me(o)?);
            let (family, queue) = (text(o, "family")?, text(o, "queue")?);
            let lists: Vec<String> = q.load_queue_orders_many(store, &texts(o, "targets")?, &family, &queue).iter().map(|l| list_text(l)).collect();
            format!("[{}]", lists.join(","))
        }
        "qTargetsWithQueue" => {
            only(o, &["me", "family", "queue"])?;
            q.set_me(&me(o)?);
            strs_text(&q.targets_with_queue(store, &text(o, "family")?, &text(o, "queue")?))
        }
        "qPotState" => {
            only(o, &["me"])?;
            q.set_me(&me(o)?);
            js::stringify(&Json::Arr(q.pot_state(store)))
        }
        "qIntros" => {
            // `readIntros`: the stored notes as they lie (every entry with a string id).
            only(o, &["me"])?;
            let raw = crate::transport::delivery::read_text(store, &crate::doors::keys::AREGOLAND_DELIVERY_INTRO).unwrap_or_default();
            list_text(&dj::parse_list(&raw, &|i| matches!(i.field("id"), Some(Json::Str(_)))))
        }
        "qEnqueue" => {
            only(o, &["me", "now", "family", "kind", "target", "receipt", "order", "tried"])?;
            q.set_me(&me(o)?);
            let tried = opt_num(o, "tried")?.unwrap_or(0.0);
            let tried = if tried > 0.0 { tried as u64 } else { 0 };
            let ok = q.enqueue(store, &text(o, "family")?, kind_of(o)?, &text(o, "target")?, &text(o, "receipt")?, parsed(o, "order")?, tried, now(o)?);
            ok.to_string()
        }
        "qUpdate" => {
            only(o, &["me", "now", "target", "receipt", "payload"])?;
            q.set_me(&me(o)?);
            let payload = parsed(o, "payload")?;
            q.update(store, &text(o, "target")?, &text(o, "receipt")?, &|_| payload.clone(), now(o)?);
            "null".to_string()
        }
        "qAttempt" => {
            only(o, &["me", "now", "target", "receipt"])?;
            q.set_me(&me(o)?);
            q.note_attempt(store, &text(o, "target")?, &text(o, "receipt")?, now(o)?).to_string()
        }
        "qFlush" => {
            only(o, &["me"])?;
            q.set_me(&me(o)?);
            q.flush_attempts(store);
            "null".to_string()
        }
        "qHold" => {
            only(o, &["me"])?;
            q.hold_writes();
            "null".to_string()
        }
        "qDeadlines" => {
            only(o, &["me", "now", "target", "until", "receipt"])?;
            q.set_me(&me(o)?);
            q.set_deadlines(store, &text(o, "target")?, opt_num(o, "until")?, opt_text(o, "receipt")?.as_deref(), now(o)?);
            "null".to_string()
        }
        "qResend" => {
            only(o, &["me", "now", "target", "receipt"])?;
            q.set_me(&me(o)?);
            q.resend(store, &text(o, "target")?, &text(o, "receipt")?, now(o)?).to_string()
        }
        "qRemove" => {
            only(o, &["me", "target", "receipts"])?;
            q.set_me(&me(o)?);
            list_text(&q.remove(store, &text(o, "target")?, &texts(o, "receipts")?))
        }
        "qPlace" => {
            only(o, &["me", "now", "target", "family", "queue", "slots", "shelfHolds"])?;
            q.set_me(&me(o)?);
            let ok = q.place_queue_orders(store, &text(o, "target")?, &text(o, "family")?, &text(o, "queue")?, &slots(o)?, flag(o, "shelfHolds")?, now(o)?);
            ok.to_string()
        }
        "qPlaceMany" => {
            // 5309: many lines laid with ONE write of the pot; the answer per line as one by one.
            only(o, &["me", "now", "places"])?;
            q.set_me(&me(o)?);
            let held = q.place_many(store, &places(o)?, now(o)?);
            format!("[{}]", held.iter().map(bool::to_string).collect::<Vec<_>>().join(","))
        }
        "qCarry" => {
            only(o, &["me", "now", "target", "ids", "carry"])?;
            q.set_me(&me(o)?);
            q.attach_carry(store, &text(o, "target")?, &texts(o, "ids")?, parsed(o, "carry")?, now(o)?).to_string()
        }
        "qAdopt" => {
            only(o, &["me", "orders", "identity"])?;
            q.set_me(&me(o)?);
            let Json::Arr(list) = parsed(o, "orders")? else { return Err(bad("orders")) };
            q.adopt_identity_orders(store, &list, &text(o, "identity")?).to_string()
        }
        "qBrakeTurn" => {
            only(o, &["me", "now", "order"])?;
            q.set_me(&me(o)?);
            let order = obj(o, "order")?;
            // 6863: the recipient just said it is not there — another device's
            // try did not arrive, so there is nothing to wait for. Not for the
            // families that move bytes: a transfer may be under way.
            (lifts_brake(&order, contact, now(o)?) || q.take_brake_turn(store, &order, now(o)?)).to_string()
        }
        // 6863: how long the brake still holds it — when to look again.
        "qBrakeDue" => {
            only(o, &["me", "now", "order"])?;
            q.set_me(&me(o)?);
            js_num(q.brake_due_in(store, &obj(o, "order")?, now(o)?) as f64)
        }
        "qIntroduced" => {
            only(o, &["me", "now", "target", "attested"])?;
            q.set_me(&me(o)?);
            q.note_introduced(store, &text(o, "target")?, flag(o, "attested")?, now(o)?);
            "null".to_string()
        }
        "qForget" => {
            only(o, &["me", "target", "keep"])?;
            q.set_me(&me(o)?);
            let keep = texts(o, "keep")?;
            q.forget_target(store, &text(o, "target")?, &|ord| dj::get_str(ord, "receipt").is_some_and(|r| keep.iter().any(|k| k == r)));
            "null".to_string()
        }
        "qPruneIntros" => {
            only(o, &["me", "connected"])?;
            q.set_me(&me(o)?);
            let connected = texts(o, "connected")?;
            q.prune_intros(store, &|t| connected.iter().any(|c| c == t)).to_string()
        }
        "qMayDeliver" => {
            only(o, &["me", "order", "acknowledges", "senderIsMine"])?;
            q.set_me(&me(o)?);
            let ids = Answers { identity: None, sender_is_mine: flag(o, "senderIsMine")? };
            q.may_i_deliver(store, &obj(o, "order")?, flag(o, "acknowledges")?, &ids).to_string()
        }
        "qPotUpsert" => {
            only(o, &["me", "item", "tombstoned"])?;
            q.set_me(&me(o)?);
            let dead = flag(o, "tombstoned")?;
            q.apply_upsert(store, &parsed(o, "item")?, &|_| dead).to_string()
        }
        "qPotRemove" => {
            only(o, &["me", "id"])?;
            q.set_me(&me(o)?);
            q.apply_remove(store, &text(o, "id")?).to_string()
        }
        "qIntroUpsert" => {
            only(o, &["me", "item"])?;
            q.apply_intro_upsert(store, &parsed(o, "item")?).to_string()
        }
        "qIntroRemove" => {
            only(o, &["me", "id"])?;
            q.apply_intro_remove(store, &text(o, "id")?).to_string()
        }
        "qRosterMint" => {
            only(o, &["me", "target", "claimNonce", "attestedNonce"])?;
            let i = RosterIntros::mint_with(&text(o, "target")?, &text(o, "claimNonce")?, &text(o, "attestedNonce")?);
            format!("{{\"target\":{},\"claim\":{},\"attested\":{}}}", js_str(&i.target), js_str(&i.claim), js_str(&i.attested))
        }
        "qRosterOpen" => {
            only(o, &["me", "target", "claim", "attested"])?;
            let i = order::RosterIntro { target: text(o, "target")?, claim: text(o, "claim")?, attested: text(o, "attested")? };
            rosters.open(&i);
            "null".to_string()
        }
        "qRosterAck" => {
            only(o, &["me", "peer", "id"])?;
            rosters.read_ack(&text(o, "peer")?, &text(o, "id")?).map_or_else(|| "null".to_string(), |i| format!("{{\"target\":{},\"attested\":{}}}", js_str(&i.id), i.attested))
        }
        _ => return Ok(None),
    };
    Ok(Some(done(q, ret)))
}
