//! Attacks on card 0's part `delivery` (4454d): a resend storm or a wait past
//! the ceiling, a record that holds an entry back past its spacing, an empty
//! receipt that blocks another, a receipt for another send counted as
//! „delivered", a same-person claim that delivers what nobody acknowledged, a
//! kind or member the face does not know.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn text(v: Value) -> Value {
    match v {
        Value::String(s) => serde_json::from_str(&s).unwrap(),
        other => panic!("not a text: {other}"),
    }
}

fn ask(m: &AppModel, q: Value) -> Value {
    text(m.query(Card::App, json!({ "delivery": q })).unwrap())
}

fn act(m: &mut AppModel, a: Value) -> Value {
    text(m.act(Card::App, json!({ "delivery": a })).unwrap())
}

/// Whatever count comes in, the spacing stays between 15 s and 5 min.
#[test]
fn no_storm_and_no_endless_wait() {
    let m = model();
    for unacked in [json!(-1e300), json!(-1), json!(0), json!(0.9), json!(16), json!(1e300), json!("NaN"), json!("Infinity"), json!("-Infinity")] {
        let ms = ask(&m, json!({ "q": "spacingMs", "unacked": unacked })).as_f64().unwrap();
        assert!((15_000.0..=300_000.0).contains(&ms), "{unacked}: {ms}");
    }
}

/// A record never holds an entry back past its spacing, and an empty receipt
/// neither makes a record nor blocks another entry.
#[test]
fn a_record_holds_no_longer_than_its_spacing() {
    let mut m = model();
    act(&mut m, json!({ "op": "noteSend", "kind": "message", "room": "r", "receipt": "m", "startedAt": 1_000, "unacked": 3, "now": 1_000 }));
    assert_eq!(act(&mut m, json!({ "op": "notDue", "kind": "message", "room": "r", "receipt": "m", "unacked": 3, "now": 1_000 + 120_000 })), json!(false));
    assert_eq!(act(&mut m, json!({ "op": "noteSend", "kind": "message", "room": "r", "receipt": "", "startedAt": 5, "unacked": 0, "now": 5 })), Value::Null);
    for receipt in [json!(""), Value::Null] {
        assert_eq!(act(&mut m, json!({ "op": "notDue", "kind": "message", "room": "r", "receipt": receipt, "unacked": 0, "now": 6 })), json!(false));
    }
    assert_eq!(ask(&m, json!({ "q": "dueIn", "kind": "message", "room": "r", "receipt": null, "unacked": 0, "now": 6 })), json!(0));
}

/// A receipt for another send of the same target, or a same-person claim
/// alone, never turns a sending into „delivered".
#[test]
fn nothing_unacknowledged_reads_delivered() {
    let m = model();
    let base = json!({ "q": "fold", "recipients": ["A", "B"], "parked": [["A", "r1"], ["B", "r1"]], "reached": [["A", "old"], ["B", "old"]],
        "orders": [], "same": [["A", "B"], ["B", "A"]], "now": 10 });
    let got = ask(&m, base);
    assert_ne!(got["state"], json!("delivered"), "{got}");
    let forged = json!({ "q": "fold", "recipients": ["A", "B"], "parked": [["A", "r1"]], "reached": [["X", "r1"]],
        "orders": [{ "target": "B", "triesUntil": 5 }], "same": [["X", "A"], ["A", "X"]], "now": 10 });
    assert_eq!(ask(&m, forged)["state"], json!("not-delivered"));
}

/// A kind outside DELIVERY_RULES, a member the shape does not know or a
/// value of the wrong form is refused — never a guess.
#[test]
fn an_unknown_shape_is_refused() {
    let mut m = model();
    for q in [
        json!({ "q": "spacingMs", "unacked": 1, "x": 1 }),
        json!({ "q": "spacingMs", "unacked": "lots" }),
        json!({ "q": "fold", "recipients": [], "parked": [], "reached": [], "orders": [{ "target": "A", "evil": 1 }], "same": [], "now": 0 }),
        json!({ "q": "fold", "recipients": [], "parked": [["A"]], "reached": [], "orders": [], "same": [], "now": 0 }),
        json!({ "q": "dueIn", "kind": "not-a-kind", "room": "r", "receipt": "m", "unacked": 0, "now": 0 }),
        json!({ "q": "nope" }),
    ] {
        let got = m.query(Card::App, json!({ "delivery": q.clone() }));
        assert!(matches!(got, Err(CoreError::Format(_))), "{q}: {got:?}");
    }
    for a in [
        json!({ "op": "noteSend", "kind": "not-a-kind", "room": "r", "receipt": "m", "startedAt": 0, "unacked": 0, "now": 0 }),
        json!({ "op": "forgetFresh", "room": "r", "now": 0, "all": true }),
        json!({ "op": "wipe" }),
    ] {
        let got = m.act(Card::App, json!({ "delivery": a.clone() }));
        assert!(matches!(got, Err(CoreError::Format(_))), "{a}: {got:?}");
    }
}
