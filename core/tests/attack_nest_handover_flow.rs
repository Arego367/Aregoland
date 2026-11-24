//! Attacks on card 10's secret hand-over (5200w, `core/src/cards/cloud/nest_handover.rs`):
//! a Nest answer without its id, key or `mat: 1`, a device list that does not
//! list this device or names the Nest only as a plain device, a refusal
//! counted as handed, an error text that would carry anything into the
//! diagnosis, and a quiet hand-over every few minutes. Each asserts the safe
//! outcome.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn q(a: Value) -> Value {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    match m.query(Card::Cloud, json!({ "nestHandover": a })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    }
}

#[test]
fn the_secret_goes_only_to_a_nest_that_says_who_it_is() {
    for info in [json!({ "deviceId": "", "publicKeyJwk": { "k": 1 }, "mat": 1 }), json!({ "deviceId": 5, "publicKeyJwk": { "k": 1 }, "mat": 1 }), json!({ "deviceId": "N", "mat": 1 }), json!({ "deviceId": "N", "publicKeyJwk": { "k": 1 }, "mat": true }), json!([1])] {
        assert!(!q(json!({ "q": "handoverInfo", "info": info.to_string() })).is_null(), "{info}");
    }
}

#[test]
fn only_a_listed_device_and_a_storage_nest() {
    assert_eq!(q(json!({ "q": "handoverCluster", "self": "missing", "listed": true, "storage": true }))["result"], "unreachable");
    assert_eq!(q(json!({ "q": "handoverCluster", "self": "listed", "listed": true, "storage": false }))["result"], "not_own");
    assert_eq!(q(json!({ "q": "handoverCluster", "self": "listed", "listed": true, "storage": true })), Value::Null);
}

#[test]
fn only_an_ok_is_handed_and_errors_stay_plain() {
    for (st, err) in [(403, json!("x")), (409, Value::Null), (500, Value::Null), (401, json!("unauthorized"))] {
        let v = q(json!({ "q": "handoverPost", "ok": false, "status": st, "error": err.to_string() }));
        assert_ne!(v["result"], "handed", "{st}");
    }
    let v = q(json!({ "q": "handoverPost", "ok": false, "status": 403, "error": json!("a b\nc").to_string() }));
    assert_eq!(v["why"], "post=403");
    let long = "a".repeat(41);
    assert_eq!(q(json!({ "q": "handoverPost", "ok": false, "status": 500, "error": json!(long).to_string() }))["why"], "post=500");
    assert_eq!(q(json!({ "q": "handed", "result": "current" })), false);
}

#[test]
fn the_quiet_hand_over_at_most_every_ten_minutes() {
    let due = |tried: Value, now: f64| q(json!({ "q": "silentDue", "triedAt": tried.to_string(), "now": now }));
    assert_eq!(due(json!(0), 599_999.0), false);
    assert_eq!(due(json!(0), 600_000.0), true);
    assert_eq!(due(Value::Null, 0.0), true);
    assert_eq!(q(json!({ "q": "silentForget", "result": "refused" })), false);
}
