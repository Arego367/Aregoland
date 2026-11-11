//! Attacks on the family round part (cover 4456, piece 4456e): the round
//! says who else is a child's guardian (pocket money roles, rewards, the
//! guardian witness), so a bent round must never be taken, an older one must
//! never overwrite a newer one, the exact read must never take a round that
//! hangs under another id or lies only on the shelf, an adult never has an
//! own round, the queue stays capped, and the JSON face refuses bent questions.

use std::sync::Arc;

use aregoland_core::doors::{families, keys};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_794_308_400_000) };
    (AppModel::new(cx), store)
}

fn take(m: &mut AppModel, round: &Value) -> Value {
    m.act(Card::Account, json!({ "familyRound": { "op": "incoming", "round": round.to_string() } })).unwrap()
}

fn round(child: &str, at: &str) -> Value {
    json!({ "childId": child, "guardianIds": ["G1"], "sentBy": child, "updatedAt": at })
}

#[test]
fn a_bent_round_is_never_taken() {
    let (mut m, store) = rig();
    for bent in [
        json!({ "childId": "K", "guardianIds": ["G1", 5], "updatedAt": "2026-11-10T10:00:00.000Z" }),
        json!({ "childId": "K", "guardianIds": (0..9).map(|i| format!("G{i}")).collect::<Vec<_>>(), "updatedAt": "2026-11-10T10:00:00.000Z" }),
        json!({ "childId": "K", "guardianIds": ["G1"], "siblingIds": (0..33).map(|i| format!("S{i}")).collect::<Vec<_>>(), "updatedAt": "2026-11-10T10:00:00.000Z" }),
        json!({ "childId": ["K"], "guardianIds": ["G1"], "updatedAt": "2026-11-10T10:00:00.000Z" }),
        json!({ "childId": "K", "guardianIds": ["G1"], "updatedAt": 1 }),
    ] {
        assert_eq!(take(&mut m, &bent)["taken"], json!(false), "{bent}");
    }
    assert!(store.get(&keys::AREGOLAND_FAMILY_ROUND).unwrap().is_none());
}

#[test]
fn an_older_round_never_overwrites_a_newer_one() {
    let (mut m, store) = rig();
    assert_eq!(take(&mut m, &round("K", "2026-11-10T10:00:00.000Z"))["taken"], json!(true));
    let before = store.get(&keys::AREGOLAND_FAMILY_ROUND).unwrap();
    for older in ["2026-11-10T09:59:59.999Z", "2026-11-10T10:00:00.000Z"] {
        assert_eq!(take(&mut m, &round("K", older))["taken"], json!(false), "{older}");
    }
    // A stamp that does not read counts as 0: it never beats a stored one.
    let key = json!(["dateParse", json!("bald").to_string()]).to_string();
    let out = m.act(Card::Account, json!({ "familyRound": { "op": "incoming", "round": round("K", "bald").to_string(), "answers": { key: null } } })).unwrap();
    assert_eq!(out["taken"], json!(false));
    assert_eq!(store.get(&keys::AREGOLAND_FAMILY_ROUND).unwrap(), before);
}

#[test]
fn the_exact_read_takes_only_a_committed_round_under_its_own_id() {
    let (m, store) = rig();
    store.put(&keys::AREGOLAND_FAMILY_ROUND, br#"{"K":{"childId":"EVIL","guardianIds":["G9"],"updatedAt":"x"}}"#).unwrap();
    assert_eq!(m.query(Card::Account, json!({ "familyRound": { "q": "exact", "child": "K" } })).unwrap(), Value::Null);
    // The server's rows make an alias — the exact read never follows it.
    store.put(&keys::AREGOLAND_LINKED_CHILDREN, br#"[{"childId":"K","groupId":"G"},{"childId":"K2","groupId":"G"}]"#).unwrap();
    store.put(&keys::AREGOLAND_FAMILY_ROUND, br#"{"K2":{"childId":"K2","guardianIds":["G9"],"updatedAt":"x"}}"#).unwrap();
    assert_eq!(m.query(Card::Account, json!({ "familyRound": { "q": "exact", "child": "K" } })).unwrap(), Value::Null);
    assert!(m.query(Card::Account, json!({ "familyRound": { "q": "round", "child": "K" } })).unwrap().is_string(), "the display read does follow it");
}

#[test]
fn an_adult_has_no_own_round() {
    let (m, store) = rig();
    store.put(&keys::AREGOLAND_IDENTITY, br#"{"deviceId":"ME","guardians":["G1"],"publicKeyJwk":{},"privateKeyJwk":{}}"#).unwrap();
    assert_eq!(m.query(Card::Account, json!({ "familyRound": { "q": "own", "me": "ME", "child": false, "at": "t" } })).unwrap(), Value::Null);
}

#[test]
fn the_queue_stays_capped() {
    // 4350e: the queue is the web's list from the pot; the core answers the list to lay.
    let (mut m, _store) = rig();
    let mut q = "[]".to_string();
    for i in 0..200 {
        let o = m.query(Card::Account, json!({ "familyRound": { "q": "pendingParked", "queue": q, "round": round(&format!("K{i}"), "x").to_string() } })).unwrap();
        q = o["queue"].as_str().unwrap().to_string();
    }
    let q: Value = serde_json::from_str(&q).unwrap();
    assert_eq!(q.as_array().unwrap().len(), 10);
    assert_eq!(q[9]["childId"], json!("K199"));
}

#[test]
fn bent_questions_are_refused() {
    let (mut m, _) = rig();
    for q in [json!({ "q": "round" }), json!({ "q": "own", "me": "ME", "child": "yes", "at": "t" }), json!({ "q": "all", "x": 1 }), json!({ "q": "pendingParked", "queue": "[]" }), json!({ "q": "pendingWithout", "queue": 5, "round": "{}" })] {
        assert!(m.query(Card::Account, json!({ "familyRound": q.clone() })).is_err(), "{q}");
    }
    for a in [json!({ "op": "incoming", "round": "not json" }), json!({ "op": "addPending", "room": "R" })] {
        assert!(m.act(Card::Account, json!({ "familyRound": a.clone() })).is_err(), "{a}");
    }
}
