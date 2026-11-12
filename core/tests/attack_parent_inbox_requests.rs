//! Attacks on card 2's parent inbox of contact requests (cover 4456, piece
//! 4456i): a child's device relays what strangers send, so a flood must never
//! grow past the caps or a text past its bound, an answered relay id must
//! never come back as a card, an answer from another device must clear only
//! the card it names, a bent answer from the pot is never taken, and the JSON
//! face refuses bent questions.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_794_474_000_000) };
    (AppModel::new(cx), store)
}

fn act(m: &mut AppModel, a: Value) -> Value {
    let mut a = a;
    a["answers"] = json!({ "[\"rid\",\"\\\"req\\\"\"]": "req_x" });
    let out = m.act(Card::Account, json!({ "parentInbox": a.clone() })).unwrap_or_else(|e| panic!("{a}: {e}"));
    assert!(out.get("need").is_none(), "{out}");
    out
}

fn add(m: &mut AppModel, child: &str, from: &str, extra: Value) -> Value {
    let mut r = json!({ "childId": child, "fromDeviceId": from, "fromDisplayName": "N", "kind": "connect", "id": format!("{child}-{from}") });
    for (k, v) in extra.as_object().unwrap() {
        r[k] = v.clone();
    }
    act(m, json!({ "op": "add", "req": r.to_string() }))
}

fn inbox(store: &MemoryStore) -> Vec<Value> {
    store.get(&keys::AREGOLAND_PARENT_INBOX).unwrap().map_or(Vec::new(), |b| serde_json::from_slice(&b).unwrap())
}

#[test]
fn a_flood_never_grows_past_the_caps() {
    let (mut m, store) = rig();
    for i in 0..80 {
        add(&mut m, "K1", &format!("F{i}"), json!({ "preview": "x".repeat(5000), "fromDisplayName": "y".repeat(5000) }));
    }
    for c in 0..10 {
        for i in 0..40 {
            add(&mut m, &format!("C{c}"), &format!("F{i}"), json!({}));
        }
    }
    let cards = inbox(&store);
    assert_eq!(cards.len(), 300, "at most 300 in all");
    assert!(cards.iter().filter(|c| c["childId"] == "K1").count() <= 50, "at most 50 per child");
    assert!(cards.iter().all(|c| c["preview"].as_str().is_none_or(|p| p.len() <= 200) && c["fromDisplayName"].as_str().unwrap().len() <= 200));
}

#[test]
fn an_answered_relay_id_never_comes_back() {
    let (mut m, store) = rig();
    add(&mut m, "K1", "A", json!({ "relayId": "rel-1" }));
    act(&mut m, json!({ "op": "answer", "id": "K1-A", "now": 1_794_474_000_000.0, "accept": false }));
    assert!(inbox(&store).is_empty());
    assert_eq!(add(&mut m, "K1", "A", json!({ "relayId": "rel-1", "id": "again" }))["entry"], Value::Null);
    assert!(inbox(&store).is_empty(), "a repeat of an answered request adds no card");
}

#[test]
fn an_answer_from_another_device_clears_only_its_card() {
    let (mut m, store) = rig();
    add(&mut m, "K1", "A", json!({ "relayId": "rel-A" }));
    add(&mut m, "K1", "B", json!({}));
    add(&mut m, "K2", "A", json!({}));
    let a = json!({ "id": "K1|A", "childId": "K1", "fromDeviceId": "A", "relayId": "rel-other", "answeredAt": "2026-11-12T09:00:00.000Z" });
    assert_eq!(act(&mut m, json!({ "op": "elsewhere", "answer": a.to_string() }))["dropped"], json!(false), "another relay id names another request");
    let a = json!({ "id": "K1|A", "childId": "K1", "fromDeviceId": "A", "relayId": "rel-A", "answeredAt": "2026-11-12T09:00:00.000Z" });
    assert_eq!(act(&mut m, json!({ "op": "elsewhere", "answer": a.to_string() }))["dropped"], json!(true));
    let left: Vec<String> = inbox(&store).iter().map(|c| format!("{}|{}", c["childId"].as_str().unwrap(), c["fromDeviceId"].as_str().unwrap())).collect();
    assert_eq!(left, vec!["K1|B", "K2|A"]);
}

#[test]
fn a_bent_answer_from_the_pot_never_fits() {
    let (m, _) = rig();
    for a in [json!({ "id": "K1|X", "childId": "K1", "fromDeviceId": "A" }), json!({ "id": "K1|5", "childId": "K1", "fromDeviceId": 5 }), json!(null), json!([1])] {
        let q = json!({ "parentInbox": { "q": "answerFits", "raw": a.to_string() } });
        assert_eq!(m.query(Card::Account, q).unwrap(), json!(false), "{a}");
    }
}

#[test]
fn bent_questions_are_refused() {
    let (mut m, _) = rig();
    for q in [json!({ "q": "answerFits" }), json!({ "q": "requests", "x": 1 })] {
        assert!(m.query(Card::Account, json!({ "parentInbox": q.clone() })).is_err(), "{q}");
    }
    for a in [json!({ "op": "answer", "id": "x", "now": 1 }), json!({ "op": "add", "req": "not json" }), json!({ "op": "elsewhere" })] {
        assert!(m.act(Card::Account, json!({ "parentInbox": a.clone() })).is_err(), "{a}");
    }
}
