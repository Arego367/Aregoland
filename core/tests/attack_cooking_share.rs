//! Attacks on card 14's sharing rules that moved in 4460ci
//! (`core/src/cards/cooking/suggestions.rs`): a suggestion never goes to my
//! own devices and a person with several devices counts once; a stranger,
//! a non-group chat's member and an unproven account never send; the proof
//! is asked, never guessed; a sent suggestion takes only itself off a line.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, body: Value) -> Value {
    m.query(Card::Cooking, json!({ "suggestions": body })).expect("an answer")
}

fn t(v: Value) -> String {
    v.to_string()
}

#[test]
fn never_to_me_and_a_person_counts_once() {
    let m = model();
    let r = ask(&m, json!({ "q": "recipients",
        "ids": t(json!(["b2", "b1", "me", "c1", "a1"])), "own": t(json!(["me", "me-tab"])),
        "of": t(json!([["b2", "b1", "me-tab"], ["b1", "b2"], ["me", "me-tab"], ["c1"], ["a1", "me"]])) }));
    let r: Value = serde_json::from_str(r.as_str().unwrap()).unwrap();
    assert_eq!(r["devices"], json!(["b2", "b1", "c1", "a1"]), "my devices never, each device once, in the order met");
    assert_eq!(r["persons"], json!(3), "b's two ids are one person");
}

#[test]
fn only_known_senders_and_the_proof_is_asked() {
    let m = model();
    let chats = t(json!([{ "isGroup": false, "members": ["paul"] }, { "isGroup": true, "members": ["lena"] }]));
    let known = |sender: &str, answers: Value| ask(&m, json!({ "q": "senderKnown", "sender": t(json!(sender)), "contacts": t(json!(["karin"])), "chats": chats, "answers": answers }));
    assert_eq!(known("lena", json!({})), json!({ "known": true }), "a group member");
    // Paul only shares a one-to-one chat: not known, but first the proofs are asked.
    let asked = known("paul", json!({}));
    let need = asked["need"].as_array().expect("the proofs are asked");
    assert_eq!(need.len(), 2, "karin and lena against paul — never the non-group chat's member");
    let mut answers = serde_json::Map::new();
    for n in need {
        answers.insert(n["key"].as_str().unwrap().to_string(), json!(false));
    }
    assert_eq!(known("paul", Value::Object(answers.clone())), json!({ "known": false }));
    let first = need[0]["key"].as_str().unwrap().to_string();
    answers.insert(first, json!(true));
    assert_eq!(known("paul", Value::Object(answers)), json!({ "known": true }), "one account proven");
    assert_eq!(known("", json!({})), json!({ "known": false }), "no sender, nothing asked");
}

#[test]
fn a_sent_suggestion_takes_only_itself_off() {
    let m = model();
    let items = t(json!([{ "id": "a" }, { "id": "b" }, { "id": "a" }]));
    let rest = ask(&m, json!({ "q": "pendingRest", "items": items, "id": t(json!("a")) }));
    assert_eq!(serde_json::from_str::<Value>(rest.as_str().unwrap()).unwrap(), json!([{ "id": "b" }]));
    assert_eq!(ask(&m, json!({ "q": "pendingRest", "items": items, "id": t(json!("c")) })), Value::Null, "nothing to write");
}
