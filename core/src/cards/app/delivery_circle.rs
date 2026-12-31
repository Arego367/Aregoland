//! The circle queues in the delivery pot, card 0's part `delivery` (4454ai,
//! start module; card 0 0.134.8): the mapping of `circle-pot.ts` between a
//! circle/chat/house queue's items and the orders of the travelling queue.
//!
//! * `circlePot` — which family a queue lives in (circle, chat, house) and
//!   whether a refused write may wait on the shelf (not the timeline's, not
//!   the moments');
//! * `circleMarks` — which items are entries at all and which receipt mark
//!   each carries (`null`: the platform draws a fresh slot id);
//! * `circleSlots` — the slots of a queue's whole list, the marks taken out of
//!   the item and its group named on the order;
//! * `circleItem` — an order read back as its item, the marks put back;
//! * `circleSpace` — the house orders of one space, per target;
//! * 5987e `circleOrderOf` — which order of a queue an entry is (its receipt
//!   mark), for the resend run's gate (the gate then asks recognition before
//!   delivery and only then the brake, `mayDeliverCircleItem`);
//! * 5987e `circleLegacy` — an old device-local list moved into the pot: its
//!   entries that are objects, after what the pot already holds.
//!
//! Members keep JavaScript's order: an overwritten member keeps its place, a
//! new one goes to the end, as an object spread does. Every answer is JSON text.

use serde_json::Value;

use crate::js::js_str;
use crate::transport::delivery::json::{js, Json};
use crate::transport::delivery::order::attempts_of;
use crate::viewmodel::CoreError;

type O = serde_json::Map<String, Value>;

const CHAT_QUEUES: &[&str] = &["edit", "delete", "clear", "restore-ask", "restore-grant", "resync"];
const HOUSE_QUEUES: &[&str] = &["booking", "absence", "room-task", "shopping", "pocket-money", "family-round", "nest-invite", "nest-invite-answer", "house-points", "house-chat"];
const SHELF_IS_NOT_HELD: &[&str] = &["timeline", "moment"];
const ORDER_MARK: &str = "order";

fn bad(why: &str) -> CoreError {
    CoreError::Format(format!("delivery: {why}"))
}

fn only(o: &O, members: &[&str], what: &str) -> Result<(), CoreError> {
    match o.keys().find(|k| !members.contains(&k.as_str())) {
        Some(extra) => Err(bad(&format!("unknown member {extra} of {what}"))),
        None => Ok(()),
    }
}

fn text(o: &O, k: &str) -> Result<String, CoreError> {
    o.get(k).and_then(Value::as_str).map(str::to_string).ok_or_else(|| bad(k))
}

fn parsed(o: &O, k: &str) -> Result<Json, CoreError> {
    js::parse(&text(o, k)?).ok_or_else(|| bad(k))
}

fn texts(o: &O, k: &str) -> Result<Vec<String>, CoreError> {
    o.get(k).and_then(Value::as_array).ok_or_else(|| bad(k))?.iter().map(|v| v.as_str().map(str::to_string).ok_or_else(|| bad(k))).collect()
}

pub fn family_of(queue: &str) -> &'static str {
    if CHAT_QUEUES.contains(&queue) {
        "chat"
    } else if HOUSE_QUEUES.contains(&queue) {
        "house"
    } else {
        "circle"
    }
}

type Members = Vec<(String, Json)>;

fn members(j: &Json) -> Members {
    match j {
        Json::Obj(m) => m.clone(),
        _ => vec![],
    }
}

/// `{...m, [k]: v}`: in its place when it is there, else at the end.
fn set(m: &mut Members, k: &str, v: Json) {
    match m.iter_mut().find(|(x, _)| x == k) {
        Some(slot) => slot.1 = v,
        None => m.push((k.to_string(), v)),
    }
}

fn without(m: &Members, keys: &[&str]) -> Members {
    m.iter().filter(|(k, _)| !keys.contains(&k.as_str())).cloned().collect()
}

fn get<'a>(m: &'a Members, k: &str) -> Option<&'a Json> {
    m.iter().find(|(x, _)| x == k).map(|(_, v)| v)
}

/// `marksOf`: the item's `_receipt` when it is an object.
fn marks_of(item: &Json) -> Members {
    match item.field("_receipt") {
        Some(r @ Json::Obj(_)) => members(r),
        _ => vec![],
    }
}

fn is_entry(item: &Json) -> bool {
    matches!(item, Json::Obj(_))
}

/// The item's receipt mark: a non-empty text, else none.
fn mark_of(item: &Json) -> Option<String> {
    match get(&marks_of(item), ORDER_MARK) {
        Some(Json::Str(s)) if !s.is_empty() => Some(s.clone()),
        _ => None,
    }
}

/// `groupOf`: `groupId ?? item.groupId ?? evt.groupId`, a non-empty text.
fn group_of(item: &Json) -> Option<String> {
    let present = |v: Option<&Json>| v.filter(|j| !matches!(j, Json::Null)).cloned();
    let g = present(item.field("groupId"))
        .or_else(|| present(item.field("item").and_then(|i| i.field("groupId"))))
        .or_else(|| present(item.field("evt").and_then(|e| e.field("groupId"))));
    match g {
        Some(Json::Str(s)) if !s.is_empty() => Some(s),
        _ => None,
    }
}

/// JavaScript's `Number(v)` for a count: finite and above 0, floored, else 0.
fn count(v: Option<&Json>) -> f64 {
    let n = v.map_or(0.0, |j| crate::js::js_number(&serde_json::from_str::<Value>(&js::stringify(j)).unwrap_or(Value::Null)));
    if n.is_finite() && n > 0.0 { n.floor() } else { 0.0 }
}

/// One slot of a queue's list (`slotOf`), as the queue's `placeQueueOrders` reads it.
fn slot_text(item: &Json, queue: &str, kind: &str, fresh_id: Option<&str>) -> String {
    let m = marks_of(item);
    let known = mark_of(item);
    let marks = without(&m, &[ORDER_MARK, "attempts", "triesUntil"]);
    let mut it = members(item);
    set(&mut it, "_receipt", Json::Obj(marks));
    let mut order: Members = vec![("queue".into(), Json::Str(queue.into()))];
    if let Some(g) = group_of(item) {
        order.push(("groupId".into(), Json::Str(g)));
    }
    order.push(("item".into(), Json::Obj(it)));
    let receipt = known.clone().or_else(|| fresh_id.map(str::to_string)).unwrap_or_default();
    let mut slot: Members = vec![
        ("receipt".into(), Json::Str(receipt)),
        ("fresh".into(), Json::Bool(known.is_none())),
        ("kind".into(), Json::Str(kind.into())),
        ("order".into(), Json::Obj(order)),
    ];
    if let Some(Json::Num(t)) = get(&m, "triesUntil") {
        if t.is_finite() {
            slot.push(("triesUntil".into(), Json::Num(*t)));
        }
    }
    slot.push(("attempts".into(), Json::Num(count(get(&m, "attempts")))));
    js::stringify(&Json::Obj(slot))
}

/// `asItem`: the order's item with its marks put back.
fn item_text(order: &Json) -> String {
    let base = match order.field("order").and_then(|o| o.field("item")) {
        Some(i @ Json::Obj(_)) => members(i),
        _ => vec![],
    };
    let base_json = Json::Obj(base.clone());
    let mut marks = without(&marks_of(&base_json), &["attempts", "triesUntil"]);
    let receipt = order.field("receipt").cloned().unwrap_or(Json::Null);
    set(&mut marks, ORDER_MARK, receipt);
    let o = crate::transport::delivery::json::obj_of(order).unwrap_or_default();
    let n = attempts_of(&o);
    if n > 0 {
        set(&mut marks, "attempts", Json::Num(n as f64));
    }
    if let Some(t) = order.field("triesUntil") {
        set(&mut marks, "triesUntil", t.clone());
    }
    let mut out = base;
    set(&mut out, "_receipt", Json::Obj(marks));
    js::stringify(&Json::Obj(out))
}

/// A question of the circle queues, or `None`.
pub fn query(what: &str, o: &O) -> Result<Option<String>, CoreError> {
    Ok(Some(match what {
        "circlePot" => {
            only(o, &["q", "queue"], what)?;
            let queue = text(o, "queue")?;
            format!("{{\"family\":{},\"shelfHolds\":{}}}", js_str(family_of(&queue)), !SHELF_IS_NOT_HELD.contains(&queue.as_str()))
        }
        "circleMarks" => {
            only(o, &["q", "items"], what)?;
            let Json::Arr(items) = parsed(o, "items")? else { return Err(bad("items")) };
            let parts: Vec<String> = items
                .iter()
                .map(|i| if !is_entry(i) { "{\"skip\":true}".to_string() } else { format!("{{\"mark\":{}}}", mark_of(i).map_or_else(|| "null".to_string(), |m| js_str(&m))) })
                .collect();
            format!("[{}]", parts.join(","))
        }
        "circleSlots" => {
            only(o, &["q", "queue", "kinds", "items", "fresh"], what)?;
            let queue = text(o, "queue")?;
            let kinds = texts(o, "kinds")?;
            let Json::Arr(items) = parsed(o, "items")? else { return Err(bad("items")) };
            let fresh: Vec<Option<String>> = o.get("fresh").and_then(Value::as_array).ok_or_else(|| bad("fresh"))?.iter().map(|v| v.as_str().map(str::to_string)).collect();
            if kinds.len() != items.len() || fresh.len() != items.len() {
                return Err(bad("one kind and one fresh id per item"));
            }
            let mut parts = Vec::new();
            for (i, item) in items.iter().enumerate() {
                if !is_entry(item) {
                    return Err(bad("an item that is no entry"));
                }
                parts.push(slot_text(item, &queue, &kinds[i], fresh[i].as_deref()));
            }
            format!("[{}]", parts.join(","))
        }
        "circleItems" => {
            only(o, &["q", "orders"], what)?;
            let Json::Arr(orders) = parsed(o, "orders")? else { return Err(bad("orders")) };
            format!("[{}]", orders.iter().map(item_text).collect::<Vec<_>>().join(","))
        }
        "circleMark" => {
            only(o, &["q", "item"], what)?;
            mark_of(&parsed(o, "item")?).map_or_else(|| "null".to_string(), |m| js_str(&m))
        }
        "circleOrderOf" => {
            only(o, &["q", "mark", "orders"], what)?;
            let mark = text(o, "mark")?;
            let Json::Arr(orders) = parsed(o, "orders")? else { return Err(bad("orders")) };
            let at = orders.iter().position(|ord| ord.field("receipt").and_then(Json::str) == Some(mark.as_str()));
            at.map_or_else(|| "-1".to_string(), |i| i.to_string())
        }
        "circleLegacy" => {
            only(o, &["q", "now", "old"], what)?;
            let Json::Arr(now) = parsed(o, "now")? else { return Err(bad("now")) };
            let Json::Arr(old) = parsed(o, "old")? else { return Err(bad("old")) };
            let old: Vec<Json> = old.into_iter().filter(is_entry).collect();
            if old.is_empty() {
                "{\"items\":null,\"moved\":0}".to_string()
            } else {
                let moved = old.len();
                let all: Vec<Json> = now.into_iter().chain(old).collect();
                format!("{{\"items\":{},\"moved\":{}}}", js_str(&js::stringify(&Json::Arr(all))), moved)
            }
        }
        "circleSpace" => {
            only(o, &["q", "orders", "spaceId"], what)?;
            let space = text(o, "spaceId")?;
            let Json::Arr(orders) = parsed(o, "orders")? else { return Err(bad("orders")) };
            let mut by: Vec<(String, Vec<String>)> = Vec::new();
            for ord in &orders {
                let item = ord.field("order").and_then(|x| x.field("item"));
                let sp = item.and_then(|i| i.field("spaceId").filter(|j| !matches!(j, Json::Null)).or_else(|| i.field("msg").and_then(|m| m.field("spaceId"))));
                if sp.and_then(Json::str) != Some(space.as_str()) {
                    continue;
                }
                let target = ord.field("target").and_then(Json::str).unwrap_or("").to_string();
                let receipt = ord.field("receipt").and_then(Json::str).unwrap_or("").to_string();
                match by.iter_mut().find(|(t, _)| *t == target) {
                    Some((_, l)) => l.push(receipt),
                    None => by.push((target, vec![receipt])),
                }
            }
            let parts: Vec<String> = by
                .iter()
                .map(|(t, r)| format!("[{},[{}]]", js_str(t), r.iter().map(|x| js_str(x)).collect::<Vec<_>>().join(",")))
                .collect();
            format!("[{}]", parts.join(","))
        }
        _ => return Ok(None),
    }))
}
