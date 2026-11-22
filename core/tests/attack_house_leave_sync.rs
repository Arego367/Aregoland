//! Attacks on card 6's leave sync rules (5202c,
//! `core/src/cards/house/leave_sync.rs`): a request that must not travel or
//! be carried, a poster that is not mine, a carry to myself or to nobody, a
//! roster key from the wrong row or in the wrong order, a drop that takes a
//! still-wanted copy or another house's, the answer brake at its edge, the
//! roster sent to myself or to the server's name, a death of another house.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn model(pending: Option<Value>) -> AppModel {
    let store = Arc::new(MemoryStore::default());
    if let Some(p) = pending {
        store.put(&LocalKey::known("aregoland_space_leave_pending").unwrap(), p.to_string().as_bytes()).unwrap();
    }
    AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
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

fn entry(from: &str, devices: Option<Value>, targets: Value) -> Value {
    let mut e = json!({ "spaceId": "h", "leave": { "space_id": "h", "device_id": from, "founder_id": "f", "left_at": 7 }, "targets": targets });
    if let Some(d) = devices {
        e["memberDevices"] = d;
    }
    e
}

#[test]
fn the_clock_is_fixed() {
    let t = roles(&model(None), "leaveTiming", json!({}));
    assert_eq!(t, json!({ "postTimeoutMs": 20000, "earlyRetriesMs": [15000, 45000, 120000], "resendIntervalMs": 300000, "doneThrottleMs": 60000 }));
}

#[test]
fn a_further_identitys_request_stays_and_is_never_carried() {
    let m = model(None);
    assert_eq!(roles(&m, "leaveTravels", json!({ "further": "haus-1" })), json!(false));
    assert_eq!(roles(&m, "leaveTravels", json!({ "further": null })), json!(true));
    assert_eq!(roles(&m, "leaveCarryPlan", json!({ "entry": entry("me", None, json!(["f"])), "me": "me", "further": "haus-1" })), Value::Null);
}

#[test]
fn only_my_own_ids_post_and_the_signer_first() {
    let m = model(None);
    let p = |from: &str, devices: Value, own: Value, token: bool| roles(&m, "leavePoster", json!({ "from": from, "memberDevices": devices, "own": own, "fromToken": token }));
    assert_eq!(p("x", json!(["x", "y"]), json!([]), false), Value::Null, "nobody of mine");
    assert_eq!(p("x", json!(["y", "z"]), json!(["z", "y"]), false), json!("y"), "the roster's order, not mine");
    assert_eq!(p("x", json!(["y"]), json!(["x", "y"]), false), json!("x"), "the signer before a sister");
    assert_eq!(p("x", json!([]), json!([]), true), json!("x"), "a token for the signer");
    assert_eq!(p("", json!([""]), json!([""]), false), Value::Null, "an empty id is nobody");
    assert_eq!(p("x", Value::Null, json!([]), false), Value::Null);
}

#[test]
fn a_carry_goes_only_from_a_named_device_and_never_to_me_or_nobody() {
    let m = model(None);
    let plan = |e: Value, me: Value| roles(&m, "leaveCarryPlan", json!({ "entry": e, "me": me, "further": null }));
    assert_eq!(plan(entry("other", None, json!(["f"])), json!("me")), Value::Null, "signed elsewhere, not named");
    assert_eq!(plan(entry("other", Some(json!(["third"])), json!(["f"])), json!("me")), Value::Null, "named another device");
    assert_eq!(plan(entry("me", None, json!(["f"])), Value::Null), Value::Null, "no identity here");
    let ok = plan(entry("other", Some(json!(["other", "me"])), json!(["f", "", "me", "a", "f"])), json!("me"));
    assert_eq!(ok["targets"], json!(["f", "a", "f"]));
    assert_eq!(ok["receipt"], json!("leave:h:7"));
    assert_eq!(ok["message"], json!({ "kind": "space-leave", "space_id": "h", "leave": { "space_id": "h", "device_id": "other", "founder_id": "f", "left_at": 7 } }));
}

#[test]
fn the_roster_keys_come_from_the_targets_rows_in_a_fixed_order() {
    let m = model(None);
    let keys = |space: Value, d: &str| roles(&m, "leaveRosterKeys", json!({ "space": space, "deviceId": d }));
    let k = |n: u8| json!({ "kty": "EC", "x": n });
    let row = json!({ "deviceId": "f", "signalBundle": { "publicKeyJwk": k(1) }, "memberDevices": { "identityPublicKeyJwk": k(2), "devices": [{ "deviceId": "f", "publicKeyJwk": k(4) }, { "deviceId": "f2", "publicKeyJwk": k(5) }] }, "deviceBundles": { "f": { "publicKeyJwk": k(3) }, "f2": { "publicKeyJwk": k(6) } } });
    assert_eq!(keys(json!({ "members": [row.clone()] }), "f"), json!([k(1), k(2), k(3), k(4)]));
    // A sister device: never the row's own keys (they are the main device's).
    assert_eq!(keys(json!({ "members": [row.clone()] }), "f2"), json!([k(6), k(5)]));
    // A row that does not hold the device gives nothing, even with a bundle under its id.
    let foreign = json!({ "deviceId": "x", "deviceBundles": { "f": { "publicKeyJwk": k(9) } } });
    assert_eq!(keys(json!({ "members": [foreign] }), "f"), json!([]));
    assert_eq!(keys(Value::Null, "f"), json!([]));
    assert_eq!(keys(json!({}), "f"), json!([]));
}

#[test]
fn a_drop_takes_only_this_houses_copies_nobody_waits_on() {
    let m = model(None);
    let gone = |pending: Value, orders: Value| roles(&m, "leaveCarriesGone", json!({ "spaceId": "h", "pending": pending, "orders": orders }));
    let orders = json!([["f", ["leave:h:7", "leave:h:6", "leave:hh:7", "chat:1"]], ["a", ["leave:h:7"]], ["z", ["x"]]]);
    // The request still names f only: a's copy and f's old stamp go; another house's never.
    assert_eq!(gone(entry("me", None, json!(["f"])), orders.clone()), json!([["f", ["leave:h:6"]], ["a", ["leave:h:7"]]]));
    // No request any more: every copy of the house.
    assert_eq!(gone(Value::Null, orders), json!([["f", ["leave:h:7", "leave:h:6"]], ["a", ["leave:h:7"]]]));
}

#[test]
fn one_answer_a_minute_at_its_edge() {
    let m = model(None);
    let leave = json!({ "space_id": "h", "member_id": "g", "left_at": 7, "account_signature": "s" });
    let done = |prev: Option<f64>, now: f64| {
        let mut a = json!({ "leave": leave, "now": now });
        if let Some(p) = prev {
            a["prev"] = json!(p);
        }
        roles(&m, "leaveDoneAnswer", a)
    };
    assert_eq!(done(None, 5.0), json!({ "kind": "space-leave-done", "space_id": "h", "member_id": "g", "left_at": 7 }));
    assert_eq!(done(Some(1000.0), 60_999.0), Value::Null);
    assert_ne!(done(Some(1000.0), 61_000.0), Value::Null);
}

#[test]
fn the_roster_goes_to_the_others_and_the_role_is_my_own() {
    let m = model(None);
    let members = json!([
        { "deviceId": "me", "role": "admin" }, { "deviceId": "sis", "memberDevices": { "devices": [{ "deviceId": "me" }] } },
        { "deviceId": "aregoland" }, { "deviceId": "" }, { "deviceId": "o" },
    ]);
    let after = |founder: bool, row: Value| roles(&m, "leaveAfterApplied", json!({ "updated": { "members": members }, "me": "me", "founderDevice": founder, "myRow": row }));
    let a = after(false, json!({ "role": "admin" }));
    assert_eq!(a["rosterTo"], json!(["o"]));
    assert_eq!(a["myRole"], json!("admin"));
    assert_eq!(after(true, json!({ "role": "member" }))["myRole"], json!("founder"));
    assert_eq!(after(false, Value::Null)["myRole"], json!("guest"));
    assert_eq!(after(false, json!({}))["myRole"], json!("guest"));
}

#[test]
fn a_death_of_another_house_ends_nothing() {
    let m = model(Some(json!([entry("me", None, json!(["f"]))])));
    let first = |msg: Value, env: &str| roles(&m, "leaveDeathFor", json!({ "msg": msg, "envelopeSpaceId": env }));
    assert_eq!(first(json!({ "space_id": "h" }), "h"), json!({ "founderId": "f" }));
    assert_eq!(first(json!({ "space_id": "other" }), "h"), Value::Null);
    assert_eq!(first(json!({ "space_id": "other" }), "other"), Value::Null, "nothing parked for it");
    assert_eq!(first(json!({}), "h"), Value::Null);
    assert_eq!(first(Value::Null, "h"), Value::Null);
}
