//! Attacks on the ended-order sweep (4454s, card 0's part `delivery`): an
//! order taken a moment before its keep time ran out, an absence claimed for
//! a row no absence holds or past the cap, an endless hold, a circle queue
//! swept, shapes the face does not know.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const DAY: i64 = 86_400_000;

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Result<Value, ()> {
    match m.query(Card::App, json!({ "delivery": q })) {
        Ok(Value::String(s)) => Ok(serde_json::from_str(&s).unwrap()),
        _ => Err(()),
    }
}

fn order(kind: &str, receipt: &str, until: i64, attempts: u32) -> String {
    json!({ "kind": kind, "target": "AL-P", "receipt": receipt, "triesUntil": until, "attemptsBy": { "AL-ME": attempts } }).to_string()
}

fn due(m: &AppModel, orders: Value, now: i64, keep: i64) -> Vec<String> {
    let v = ask(m, json!({ "q": "endedDue", "orders": orders, "now": now, "keepMs": keep })).unwrap();
    v.as_array().unwrap().iter().flat_map(|p| p[1].as_array().unwrap().iter().map(|r| r.as_str().unwrap().to_string())).collect()
}

/// Not a millisecond early: an order stays until its end plus the keep time.
#[test]
fn nothing_leaves_before_its_keep_time() {
    let m = model();
    let orders = json!([{ "order": order("message", "m", 1_000, 0), "hold": null }]);
    assert!(due(&m, orders.clone(), 1_000 + DAY - 1, DAY).is_empty());
    assert_eq!(due(&m, orders, 1_000 + DAY, DAY), vec!["m"]);
}

/// An absence holds only a row that it holds, only below the cap — and an
/// endless hold keeps the order, it never makes it leave.
#[test]
fn an_absence_holds_only_where_the_row_says() {
    let m = model();
    let hold = json!(1_000 + 10 * DAY);
    let orders = json!([
        { "order": order("message", "held", 1_000, 0), "hold": hold },
        { "order": order("task", "task", 1_000, 0), "hold": hold },
        { "order": order("message", "capped", 1_000, 8), "hold": hold },
        { "order": order("file", "forever", 1_000, 0), "hold": "Infinity" },
    ]);
    assert_eq!(due(&m, orders.clone(), 1_000 + 2 * DAY, DAY), vec!["task", "capped"]);
    assert_eq!(due(&m, orders, 1_000 + 11 * DAY, DAY), vec!["held", "task", "capped"]);
}

/// 5743: an ended file order leaves after its keep time like a text — the
/// file family is swept, and its order is due exactly at end plus keep.
#[test]
fn an_ended_file_order_past_the_keep_leaves() {
    let m = model();
    let fam = ask(&m, json!({ "q": "endedFamilies" })).unwrap();
    assert!(fam.as_array().unwrap().iter().any(|f| f == "file"), "the file queue is swept");
    for kind in ["file", "group-file"] {
        let orders = json!([{ "order": order(kind, "f", 1_000, 0), "hold": null }]);
        assert!(due(&m, orders.clone(), 1_000 + DAY - 1, DAY).is_empty(), "{kind} within the keep");
        assert_eq!(due(&m, orders, 1_000 + DAY, DAY), vec!["f"], "{kind} past the keep");
    }
}

/// The circle queues are not swept, and the keep times are the decided ones.
#[test]
fn the_families_and_keep_times_are_the_decided_ones() {
    let m = model();
    let fam = ask(&m, json!({ "q": "endedFamilies" })).unwrap();
    assert_eq!(fam, json!(["text", "task", "calendar", "chat", "house", "file"]));
    assert_eq!(ask(&m, json!({ "q": "endedKeepMs", "testWorld": false })).unwrap(), json!(7 * DAY));
    assert_eq!(ask(&m, json!({ "q": "endedKeepMs", "testWorld": true })).unwrap(), json!(DAY));
}

/// Shapes the face does not know are refused, not guessed.
#[test]
fn the_face_refuses_what_it_does_not_know() {
    let m = model();
    for q in [
        json!({ "q": "endedDue", "orders": [{ "order": "[1]", "hold": null }], "now": 1, "keepMs": 1 }),
        json!({ "q": "endedDue", "orders": [{ "order": "{}", "hold": null, "extra": 1 }], "now": 1, "keepMs": 1 }),
        json!({ "q": "endedDue", "orders": [{ "order": "{}", "hold": "soon" }], "now": 1, "keepMs": 1 }),
        json!({ "q": "endedDue", "orders": [], "now": 1 }),
        json!({ "q": "endedKeepMs", "testWorld": false, "x": 1 }),
    ] {
        assert!(ask(&m, q.clone()).is_err(), "{q}");
    }
}
