//! Attacks on card 2's group creation wishes and the sweep (cover 4456, piece
//! 4456ad): the guardian's yes is bound to exactly the list he saw, so a wish
//! must never be taken with more than 30 members or with any member dropped,
//! the ask must carry every member (never cut); a withdrawal takes out only
//! the exact child and wish; the sweep must never take a card whose yes still
//! waits, and never anything when it cannot read the delivery queue for the
//! child's devices; the JSON face refuses bent questions.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_794_560_400_000) };
    (AppModel::new(cx), store)
}

fn add(m: &mut AppModel, child: &str, req: &str, members: Value) -> Value {
    let r = json!({ "id": format!("{child}-{req}"), "childId": child, "requestId": req, "groupName": "G", "members": members });
    m.act(Card::Account, json!({ "parentInbox": { "op": "groupCreateAdd", "req": r.to_string() } })).unwrap()["entry"].clone()
}

fn mem(n: usize) -> Value {
    json!((0..n).map(|i| json!({ "device_id": format!("M{i}"), "display_name": "N" })).collect::<Vec<_>>())
}

fn cards(store: &MemoryStore, key: &aregoland_core::doors::LocalKey) -> Vec<Value> {
    store.get(key).unwrap().map_or(Vec::new(), |b| serde_json::from_slice(&b).unwrap())
}

#[test]
fn a_wish_is_never_taken_shortened() {
    let (mut m, store) = rig();
    assert_eq!(add(&mut m, "K", "R1", mem(31)), Value::Null, "more than 30");
    let mut bent = mem(3);
    bent.as_array_mut().unwrap().push(json!({ "device_id": "", "display_name": "x" }));
    assert_eq!(add(&mut m, "K", "R2", bent), Value::Null, "a member without an id");
    let mut bent = mem(3);
    bent.as_array_mut().unwrap().push(json!("x"));
    assert_eq!(add(&mut m, "K", "R3", bent), Value::Null, "a member that is no object");
    assert_eq!(add(&mut m, "K", "R4", json!({ "a": 1 })), Value::Null, "no list");
    assert!(cards(&store, &keys::AREGOLAND_PARENT_GROUP_CREATE_INBOX).is_empty());
    let e: Value = serde_json::from_str(add(&mut m, "K", "R5", mem(30)).as_str().unwrap()).unwrap();
    assert_eq!(e["members"].as_array().unwrap().len(), 30, "all thirty");
}

#[test]
fn the_ask_carries_every_member() {
    let (m, _) = rig();
    let members: Vec<Value> = (0..25).map(|i| json!({ "deviceId": format!("D{i}"), "displayName": "ü".repeat(60) })).collect();
    let q = json!({ "parentInbox": { "q": "groupCreateAsk", "req": json!({ "requestId": "R", "groupName": "x", "members": members }).to_string() } });
    let p: Value = serde_json::from_str(m.query(Card::Account, q).unwrap().as_str().unwrap()).unwrap();
    assert_eq!(p["members"].as_array().unwrap().len(), 25, "never cut");
    let q = json!({ "parentInbox": { "q": "groupCreateFits", "req": json!({ "requestId": "R", "groupName": "x", "members": members }).to_string() } });
    assert_eq!(m.query(Card::Account, q).unwrap(), json!(false), "too big says so — no shortened wish instead");
}

#[test]
fn a_withdrawal_takes_only_its_own_wish() {
    let (mut m, store) = rig();
    add(&mut m, "K", "R1", mem(1));
    add(&mut m, "K", "R2", mem(1));
    add(&mut m, "L", "R1", mem(1));
    m.act(Card::Account, json!({ "parentInbox": { "op": "groupCreateWithdraw", "child": "K", "request": "R1" } })).unwrap();
    let left: Vec<String> = cards(&store, &keys::AREGOLAND_PARENT_GROUP_CREATE_INBOX).iter().map(|c| format!("{}|{}", c["childId"].as_str().unwrap(), c["requestId"].as_str().unwrap())).collect();
    assert_eq!(left, vec!["K|R2", "L|R1"]);
}

#[test]
fn the_sweep_never_takes_a_waiting_yes() {
    let (mut m, store) = rig();
    let c = |id: &str, extra: Value| { let mut v = json!({ "id": id, "childId": "K", "answeredAt": 5 }); for (k, x) in extra.as_object().unwrap() { v[k] = x.clone(); } v };
    store.put(&keys::AREGOLAND_PARENT_INBOX, json!([c("a", json!({ "fromDeviceId": "A" })), c("b", json!({ "fromDeviceId": "B" }))]).to_string().as_bytes()).unwrap();
    store.put(&keys::AREGOLAND_PARENT_CALENDAR_INVITE_INBOX, json!([c("e", json!({ "eventId": "E" }))]).to_string().as_bytes()).unwrap();
    store.put(&keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES, json!([{ "childId": "K", "key": "contact:B", "message": { "t": "x" } }]).to_string().as_bytes()).unwrap();
    let none = m.act(Card::Account, json!({ "parentInbox": { "op": "sweep", "devices": [] } })).unwrap();
    assert_eq!(none["count"], json!(0), "without devices nothing goes");
    let out = m.act(Card::Account, json!({ "parentInbox": { "op": "sweep", "devices": ["K"] } })).unwrap();
    assert_eq!(out["count"], json!(2));
    assert_eq!(out["saved"], json!(["contacts", "calendar"]));
    let left = cards(&store, &keys::AREGOLAND_PARENT_INBOX);
    assert_eq!(left.len(), 1);
    assert_eq!(left[0]["id"], "b", "the yes that still waits keeps its card");
}

#[test]
fn bent_questions_are_refused() {
    let (mut m, _) = rig();
    for q in [json!({ "q": "groupCreateAsk", "req": json!({ "members": "x" }).to_string() }), json!({ "q": "groupCreateAsk", "req": json!({ "members": [null] }).to_string() }), json!({ "q": "groupCreateWithdrawal" })] {
        assert!(m.query(Card::Account, json!({ "parentInbox": q.clone() })).is_err(), "{q}");
    }
    for a in [json!({ "op": "sweep" }), json!({ "op": "sweep", "devices": [5] }), json!({ "op": "groupCreateWithdraw", "child": "K" })] {
        assert!(m.act(Card::Account, json!({ "parentInbox": a.clone() })).is_err(), "{a}");
    }
}
