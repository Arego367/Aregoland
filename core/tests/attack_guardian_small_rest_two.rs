//! Attacks on card 2's second group of small guardian rules (cover 4456,
//! piece 4456bu): an id longer than the queue is never asked for, and the
//! relay payload never carries more of it; a refused or delivered send is
//! never kept as an ask; an ask is answered only by an approval or a real
//! contact; nobody but a guardian, now or once, writes the history; the JSON
//! face refuses bent questions.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::new());
    (AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) }), store)
}

fn q(m: &AppModel, part: &str, b: Value) -> Value {
    m.query(Card::Account, json!({ part: b })).unwrap()
}

#[test]
fn a_long_id_is_never_asked_for_and_never_sent_longer() {
    let (m, _) = rig();
    let long = "Z".repeat(65);
    assert_eq!(q(&m, "guardianNotes", json!({ "q": "bitteFits", "id": long.clone() })), json!(false));
    let p = q(&m, "guardianNotes", json!({ "q": "bittePlan", "f": { "deviceId": long, "displayName": "x", "alId": null, "sent": "queued", "waits": true } }));
    let payload: Value = serde_json::from_str(p["payload"].as_str().unwrap()).unwrap();
    assert_eq!(payload["from_device_id"].as_str().unwrap().len(), 64);
}

#[test]
fn only_a_waiting_or_silent_send_is_kept_and_only_a_real_answer_ends_it() {
    let (m, store) = rig();
    for sent in ["refused", "delivered", "failed"] {
        let p = q(&m, "guardianNotes", json!({ "q": "bittePlan", "f": { "deviceId": "A", "displayName": "x", "alId": null, "sent": sent, "waits": false } }));
        assert_eq!(p["record"], json!(false), "{sent}");
    }
    store.put(&keys::AREGOLAND_CHILD_GUARDIAN_BITTEN, json!([{ "kind": "contact", "deviceId": "A", "displayName": "A", "relayId": "r", "askedAt": 1 }]).to_string().as_bytes()).unwrap();
    assert_eq!(q(&m, "guardianNotes", json!({ "q": "bitteAnswered", "contacts": ["a", "A "], "norm": {} })), json!([]), "only the exact id answers");
}

#[test]
fn nobody_but_a_guardian_writes_the_history() {
    let (m, _) = rig();
    assert_eq!(q(&m, "guardianAudit", json!({ "q": "writerMay", "current": false, "former": false })), json!(false));
    assert_eq!(q(&m, "guardianAudit", json!({ "q": "admits", "guardian": "G", "kategorie": "", "aktion": "x" })), json!(false));
}

#[test]
fn the_json_face_refuses_bent_questions() {
    let (m, _) = rig();
    for (part, b) in [
        ("guardianNotes", json!({ "q": "bitteFits", "id": 5 })),
        ("guardianNotes", json!({ "q": "bitteAnswered", "contacts": "A", "norm": {} })),
        ("guardianAudit", json!({ "q": "writerMay", "current": "yes", "former": false })),
        ("guardianAudit", json!({ "q": "entryId", "guardian": "G" })),
        ("childAliases", json!({ "q": "aliasMap", "rows": [], "plain": 1 })),
    ] {
        assert!(m.query(Card::Account, json!({ part: b.clone() })).is_err(), "{b}");
    }
}
