//! Attacks on the stored yes (4454bg, card 0's part `delivery`): a yes the
//! history never issued, a yes redeemed twice, a yes for another message, a
//! receipt that names no message, a forgotten yes, shapes the face does not know.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn act(m: &mut AppModel, a: Value) -> Result<Value, ()> {
    match m.act(Card::App, json!({ "delivery": a })) {
        Ok(Value::String(s)) => Ok(serde_json::from_str(&s).unwrap()),
        _ => Err(()),
    }
}

fn issue(m: &mut AppModel, room: &str, id: &str) -> u64 {
    act(m, json!({ "op": "rvIssue", "room": room, "id": id })).unwrap().as_u64().unwrap()
}

/// Only an issued yes counts, and only once.
#[test]
fn a_yes_counts_once_and_only_when_issued() {
    let mut m = model();
    assert_eq!(act(&mut m, json!({ "op": "rvRedeem", "token": 999, "expect": "m" })).unwrap()["is"], "unvouched");
    assert_eq!(act(&mut m, json!({ "op": "rvRedeem", "token": null, "expect": "m" })).unwrap()["is"], "unvouched");
    let t = issue(&mut m, "r", "m");
    assert_eq!(act(&mut m, json!({ "op": "rvRedeem", "token": t, "expect": "m" })).unwrap(), json!({ "is": "room", "room": "r" }));
    assert_eq!(act(&mut m, json!({ "op": "rvRedeem", "token": t, "expect": "m" })).unwrap()["is"], "reused");
}

/// A yes binds to its own message: another id, none or an empty one is misbound — and still spends it.
#[test]
fn a_yes_binds_to_its_message() {
    let mut m = model();
    for expect in [json!("other"), Value::Null, json!("")] {
        let t = issue(&mut m, "r", "m");
        assert_eq!(act(&mut m, json!({ "op": "rvRedeem", "token": t, "expect": expect })).unwrap()["is"], "misbound", "{expect}");
        assert_eq!(act(&mut m, json!({ "op": "rvRedeem", "token": t, "expect": "m" })).unwrap()["is"], "reused", "spent by the wrong try");
    }
}

/// A forgotten yes is gone; tokens are never reused.
#[test]
fn a_forgotten_yes_is_gone() {
    let mut m = model();
    let t = issue(&mut m, "r", "m");
    act(&mut m, json!({ "op": "rvForget", "token": t })).unwrap();
    assert_eq!(act(&mut m, json!({ "op": "rvRedeem", "token": t, "expect": "m" })).unwrap()["is"], "unvouched");
    assert_ne!(issue(&mut m, "r", "m"), t);
}

/// Unknown shapes are refused.
#[test]
fn unknown_shapes_are_refused() {
    let mut m = model();
    assert!(act(&mut m, json!({ "op": "rvRedeem", "token": "1", "expect": "m" })).is_err());
    assert!(act(&mut m, json!({ "op": "rvRedeem", "token": 1, "expect": 5 })).is_err());
    assert!(act(&mut m, json!({ "op": "rvIssue", "room": "r" })).is_err());
    assert!(m.query(Card::App, json!({ "delivery": { "q": "rvDue", "filed": 1 } })).is_err());
}
