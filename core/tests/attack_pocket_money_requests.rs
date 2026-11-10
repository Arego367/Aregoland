//! Attacks on card 11's pocket money requests and queue per line (cover 4456,
//! piece 4456t): a cash request asks a guardian for money, so a guardian must
//! never open one in the child's name nor the child resolve its own, a
//! resolved request never opens again, a stamp from the future never wins, a
//! bent request is never taken, the queue never grows past its cap and never
//! lets an unsent version leave, and the JSON face refuses bent questions.

use std::sync::Arc;

use aregoland_core::doors::{families, keys};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_794_301_200_000) };
    (AppModel::new(cx), store)
}

fn req(status: &str, at: &str) -> Value {
    json!({ "id": "r1", "childId": "K", "kind": "cash", "amountCents": 300, "status": status, "createdBy": "K", "createdAt": "2026-11-01T10:00:00.000Z", "updatedAt": at })
}

fn act(m: &mut AppModel, a: Value) -> Value {
    let out = m.act(Card::Circle, json!({ "pocketMoney": a.clone() })).unwrap_or_else(|e| panic!("{a}: {e}"));
    assert!(out.get("need").is_none(), "{out}");
    out
}

fn peer(m: &mut AppModel, r: &Value, child: bool) -> bool {
    act(m, json!({ "op": "requestPeer", "raw": r.to_string(), "child": child }))["applied"] == json!(true)
}

fn stored(store: &MemoryStore) -> Value {
    serde_json::from_slice(&store.get(&keys::AREGOLAND_POCKET_MONEY_REQUESTS).unwrap().unwrap()).unwrap()
}

#[test]
fn only_the_child_opens_and_only_a_guardian_resolves() {
    let (mut m, store) = rig();
    assert!(!peer(&mut m, &req("open", "2026-11-01T10:00:00.000Z"), false), "a guardian never opens in the child's name");
    assert!(store.get(&keys::AREGOLAND_POCKET_MONEY_REQUESTS).unwrap().is_none());
    assert!(peer(&mut m, &req("open", "2026-11-01T10:00:00.000Z"), true));
    assert!(!peer(&mut m, &req("done", "2026-11-02T10:00:00.000Z"), true), "the child never resolves its own");
    assert!(peer(&mut m, &req("done", "2026-11-02T10:00:00.000Z"), false));
    assert!(!peer(&mut m, &req("open", "2026-11-03T10:00:00.000Z"), true), "a resolved request never opens again");
    assert_eq!(stored(&store)[0]["status"], json!("done"));
}

#[test]
fn a_stamp_from_the_future_never_wins() {
    let (mut m, store) = rig();
    assert!(peer(&mut m, &req("open", "2026-11-01T10:00:00.000Z"), true));
    assert!(!peer(&mut m, &req("declined", "2099-01-01T00:00:00.000Z"), false));
    assert!(!peer(&mut m, &req("declined", "2026-11-10T09:06:00.000Z"), false), "more than five minutes ahead");
    assert_eq!(stored(&store)[0]["status"], json!("open"));
}

#[test]
fn a_bent_request_is_never_taken() {
    let (mut m, store) = rig();
    let mut bent = Vec::new();
    for (k, v) in [("amountCents", json!(100_001)), ("amountCents", json!(0.5)), ("amountCents", json!(null)), ("id", json!("x".repeat(201))), ("text", json!("x".repeat(4001))), ("kind", json!("gift")), ("status", json!("paid")), ("updatedAt", json!("x".repeat(65)))] {
        let mut r = req("open", "2026-11-01T10:00:00.000Z");
        r[k] = v;
        bent.push(r);
    }
    for r in bent {
        assert!(!peer(&mut m, &r, true), "{r}");
    }
    assert!(store.get(&keys::AREGOLAND_POCKET_MONEY_REQUESTS).unwrap().is_none());
    let add = |m: &mut AppModel, a: Value| act(m, json!({ "op": "request", "args": a.to_string(), "at": "2026-11-10T09:00:00.000Z", "answers": { "[\"rid\",\"\\\"pmr\\\"\"]": "pmr-1" } }))["request"].clone();
    assert_eq!(add(&mut m, json!({ "childId": "K", "kind": "cash", "amountCents": 100_001, "createdBy": "K" })), Value::Null);
    assert_eq!(add(&mut m, json!({ "childId": "K", "kind": "wish", "text": " \n ", "createdBy": "K" })), Value::Null);
}

#[test]
fn the_queue_keeps_its_cap_and_only_the_sent_version_leaves() {
    let (mut m, store) = rig();
    let key = families::AREGOLAND_POCKET_MONEY_PENDING_.key("room");
    let full: Vec<Value> = (0..500).map(|i| json!({ "kind": "entry", "entry": { "id": format!("f{i}") } })).collect();
    store.put(&key, json!(full).to_string().as_bytes()).unwrap();
    let add = |m: &mut AppModel, item: Value| act(m, json!({ "op": "pendingAdd", "room": "room", "item": item.to_string() }))["stored"].clone();
    assert_eq!(add(&mut m, json!({ "kind": "entry", "entry": { "id": "new" } })), json!(false));
    let queue: Vec<Value> = serde_json::from_slice(&store.get(&key).unwrap().unwrap()).unwrap();
    assert_eq!(queue.len(), 500, "nothing waiting is dropped");
    store.remove(&key).unwrap();
    let cfg = |amount: i64| json!({ "kind": "config", "config": { "childId": "K", "updatedAt": "s", "carried": [{ "date": "2026-01-05", "id": "pm-K-2026-01-05", "amountCents": amount }] } });
    assert_eq!(add(&mut m, cfg(300)), json!(true));
    act(&mut m, json!({ "op": "pendingRemove", "room": "room", "item": cfg(301).to_string() }));
    assert!(store.get(&key).unwrap().is_some(), "a poorer version with the same stamp never clears the richer one");
    act(&mut m, json!({ "op": "pendingRemove", "room": "room", "item": cfg(300).to_string() }));
    assert!(store.get(&key).unwrap().is_none());
}

#[test]
fn bent_questions_are_refused() {
    let (mut m, _) = rig();
    for q in [json!({ "q": "requests", "child": "K" }), json!({ "q": "pending" }), json!({ "q": "allRequests", "x": 1 })] {
        assert!(m.query(Card::Circle, json!({ "pocketMoney": q.clone() })).is_err(), "{q}");
    }
    for a in [json!({ "op": "requestPeer", "raw": "{}" }), json!({ "op": "resolve", "id": "r", "status": "done" }), json!({ "op": "pendingAdd", "room": "r", "item": "not json" }), json!({ "op": "requestIn" })] {
        assert!(m.act(Card::Circle, json!({ "pocketMoney": a.clone() })).is_err(), "{a}");
    }
}
