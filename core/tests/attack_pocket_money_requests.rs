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

fn ask(m: &mut AppModel, q: Value) -> Value {
    let out = m.query(Card::Circle, json!({ "pocketMoney": q.clone() })).unwrap_or_else(|e| panic!("{q}: {e}"));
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
    // 4350d: the queue is the web's list from the pot; the core answers the list to lay.
    let (mut m, _store) = rig();
    let full: Vec<Value> = (0..500).map(|i| json!({ "kind": "entry", "entry": { "id": format!("f{i}") } })).collect();
    let park = |m: &mut AppModel, queue: &Value, item: Value| ask(m, json!({ "q": "pendingParked", "queue": queue.to_string(), "item": item.to_string() }))["queue"].clone();
    assert_eq!(park(&mut m, &json!(full), json!({ "kind": "entry", "entry": { "id": "new" } })), Value::Null, "a full line refuses — nothing waiting is dropped");
    let cfg = |amount: i64| json!({ "kind": "config", "config": { "childId": "K", "updatedAt": "s", "carried": [{ "date": "2026-01-05", "id": "pm-K-2026-01-05", "amountCents": amount }] } });
    let q: Value = serde_json::from_str(park(&mut m, &json!([]), cfg(300)).as_str().unwrap()).unwrap();
    let without = |m: &mut AppModel, queue: &Value, item: Value| -> Value {
        serde_json::from_str(ask(m, json!({ "q": "pendingWithout", "queue": queue.to_string(), "item": item.to_string() }))["queue"].as_str().unwrap()).unwrap()
    };
    assert_eq!(without(&mut m, &q, cfg(301)).as_array().unwrap().len(), 1, "a poorer version with the same stamp never clears the richer one");
    assert_eq!(without(&mut m, &q, cfg(300)).as_array().unwrap().len(), 0);
}

#[test]
fn bent_questions_are_refused() {
    let (mut m, _) = rig();
    for q in [json!({ "q": "requests", "child": "K" }), json!({ "q": "pending" }), json!({ "q": "allRequests", "x": 1 }), json!({ "q": "pendingParked", "queue": "[]", "item": "not json" })] {
        assert!(m.query(Card::Circle, json!({ "pocketMoney": q.clone() })).is_err(), "{q}");
    }
    for a in [json!({ "op": "requestPeer", "raw": "{}" }), json!({ "op": "resolve", "id": "r", "status": "done" }), json!({ "op": "requestIn" })] {
        assert!(m.act(Card::Circle, json!({ "pocketMoney": a.clone() })).is_err(), "{a}");
    }
}
