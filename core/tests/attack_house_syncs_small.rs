//! Attacks on card 6's small house sync rules (5202f,
//! `core/src/cards/house/syncs_small.rs`): a relay on mobile data nobody
//! allowed, a backoff that never stops growing or starts at zero, a house
//! subscribed twice or never dropped, a room-rights change sent to myself or
//! the server's name, a refused change tried again, a removal answer twice a
//! minute, a stranger's death purged on the server, a purge forgotten while
//! the server asked to retry.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn roles(m: &AppModel, op: &str, args: Value) -> Value {
    let mut q = Map::new();
    q.insert("q".into(), json!(op));
    q.insert("clock".into(), json!("0"));
    for (k, v) in args.as_object().unwrap() {
        q.insert(k.clone(), Value::String(v.to_string()));
    }
    match m.query(Card::House, json!({ "roles": q })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        v => panic!("{op}: no answer text: {v}"),
    }
}

#[test]
fn no_relay_on_mobile_data_unless_allowed() {
    let m = model();
    let r = |en: bool, md: bool, cell: bool| roles(&m, "helperShouldRelay", json!({ "config": { "enabled": en, "mobileData": md }, "cellular": cell }));
    assert_eq!(r(true, false, true), json!(false));
    assert_eq!(r(true, true, true), json!(true));
    assert_eq!(r(true, false, false), json!(true));
    assert_eq!(r(false, true, false), json!(false));
    assert_eq!(roles(&m, "helperShouldRelay", json!({ "config": null, "cellular": false })), json!(false));
}

#[test]
fn the_backoff_starts_at_five_seconds_and_stops_at_five_minutes() {
    let m = model();
    let t = roles(&m, "helperTiming", json!({}));
    assert_eq!(t, json!({ "reconnectMs": 4000, "retryMinMs": 5000 }));
    let mut d = 5000.0;
    let mut waits = Vec::new();
    for _ in 0..9 {
        let s = roles(&m, "helperRetry", json!({ "delay": d }));
        waits.push(s["wait"].as_f64().unwrap());
        d = s["next"].as_f64().unwrap();
    }
    assert_eq!(waits, vec![5000.0, 10000.0, 20000.0, 40000.0, 80000.0, 160000.0, 300000.0, 300000.0, 300000.0]);
}

#[test]
fn subscriptions_follow_the_active_houses_exactly() {
    let m = model();
    let d = roles(&m, "helperSubsDiff", json!({ "active": ["a", "b", "c"], "subscribed": ["b", "x", "y"] }));
    assert_eq!(d, json!({ "add": ["a", "c"], "remove": ["x", "y"] }));
    assert_eq!(roles(&m, "helperSubsDiff", json!({ "active": [], "subscribed": [] })), json!({ "add": [], "remove": [] }));
}

#[test]
fn the_signed_string_names_house_device_and_moment() {
    let m = model();
    assert_eq!(roles(&m, "helperSubCanonical", json!({ "spaceId": "h|x", "deviceId": "d", "timestamp": 5 })), json!("helper-sub|h|x|d|5"));
    let login: Value = serde_json::from_str(roles(&m, "helperAuthMessage", json!({ "identity": { "deviceId": "d" }, "fskLevel": null })).as_str().unwrap()).unwrap();
    assert_eq!(login, json!({ "type": "auth", "deviceId": "d", "fsk_stufe": 0, "hideOnlineStatus": true }), "no name, no FSK: level 0, the status hidden");
}

#[test]
fn room_rights_never_go_to_me_or_the_server_and_a_refusal_ends_it() {
    let m = model();
    let space = json!({ "founderId": "f", "members": [{ "deviceId": "me" }, { "deviceId": "a" }, { "deviceId": "aregoland" }, { "deviceId": "" }, { "deviceId": "a" }, { "deviceId": "f" }] });
    assert_eq!(roles(&m, "roomRightsRecipients", json!({ "space": space, "me": "me" })), json!(["a", "f"]));
    assert_eq!(roles(&m, "roomRightsRecipients", json!({ "space": null, "me": "me" })), json!([]));
    let retry = |res: Value, round: f64| roles(&m, "roomRightsRetry", json!({ "result": res, "round": round }));
    assert_eq!(retry(json!({ "ok": false, "reason": "rejected" }), 0.0), Value::Null);
    assert_eq!(retry(json!({ "ok": true }), 0.0), Value::Null);
    assert_eq!(retry(json!({ "ok": false, "reason": "network" }), 0.0), json!(30000));
    assert_eq!(retry(json!({ "ok": false, "reason": "network" }), 2.0), json!(600000));
    assert_eq!(retry(json!({ "ok": false, "reason": "network" }), 3.0), Value::Null, "three rounds, no more");
}

#[test]
fn one_removal_answer_a_minute() {
    let m = model();
    let due = |prev: Value, now: f64| roles(&m, "removalAnswerDue", json!({ "prev": prev, "now": now }));
    assert_eq!(due(Value::Null, 0.0), json!(true));
    assert_eq!(due(json!(1000), 60_999.0), json!(false));
    assert_eq!(due(json!(1000), 61_000.0), json!(true));
}

#[test]
fn only_own_or_closed_here_deaths_are_purged_and_a_retry_stays() {
    let m = model();
    let step = |s: Value| roles(&m, "deathPurgeStep", json!({ "step": s }));
    let base = json!({ "spaceId": "h", "onlySpaceId": null, "hasIdentity": true, "interactive": false, "touch": false, "death": { "founder_id": "me" }, "me": "me", "closedHere": false });
    assert_eq!(step(base.clone()), json!("run"));
    let mut other = base.clone();
    other["death"] = json!({ "founder_id": "x" });
    assert_eq!(step(other.clone()), json!("clear"), "someone else's death is not mine to purge");
    other["closedHere"] = json!(true);
    assert_eq!(step(other), json!("run"));
    let mut none = base.clone();
    none["death"] = Value::Null;
    assert_eq!(step(none), json!("clear"));
    let mut touch = base.clone();
    touch["touch"] = json!(true);
    assert_eq!(step(touch.clone()), json!("skip"), "no silent touch");
    touch["interactive"] = json!(true);
    assert_eq!(step(touch), json!("run"));
    let mut only = base.clone();
    only["onlySpaceId"] = json!("other");
    assert_eq!(step(only), json!("skip"));
    assert_eq!(roles(&m, "deathPurgeClears", json!({ "outcome": "retry" })), json!(false));
    assert_eq!(roles(&m, "deathPurgeClears", json!({ "outcome": "refused" })), json!(true));
}
