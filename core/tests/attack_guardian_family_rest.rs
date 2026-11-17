//! Attacks on the last guardian and family rules (cover 4456, piece 4456bv):
//! a reward is never minted for a child that is not mine; with a family round
//! nobody outside it gets the reward; a farewell without a signature never
//! drops the child's history notes nor another child's packages; a rebind
//! never signs without an answer from the cache; the JSON face refuses bent
//! questions.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn q(m: &AppModel, card: Card, part: &str, b: Value) -> Value {
    m.query(card, json!({ part: b })).unwrap()
}

#[test]
fn rewards_go_only_to_my_child_and_its_round() {
    let m = rig();
    assert_eq!(q(&m, Card::Circle, "rewards", json!({ "q": "mine", "me": "G", "child": "K", "myChild": false })), json!(false));
    let t = q(&m, Card::Circle, "rewards", json!({ "q": "targets", "child": "K", "round": ["G1"], "isChild": true, "guardians": ["EVIL"] }));
    assert_eq!(t, json!(["K", "G1"]), "the round wins over the account's own list");
}

#[test]
fn a_farewell_without_signature_keeps_the_notes_and_other_children() {
    let m = rig();
    let items = json!([{ "childId": "K", "key": "n", "type": "guardian_audit_note" }, { "childId": "OTHER", "key": "o", "type": "x" }, { "childId": "K", "key": "s", "type": "x" }]);
    assert_eq!(q(&m, Card::Account, "auditNotes", json!({ "q": "farewellDrops", "child": "K", "items": items })), json!(["s"]));
}

#[test]
fn a_rebind_signs_only_what_the_cache_answered() {
    let m = rig();
    for next in [json!({ "entries": null, "data": "x" }), json!({}), json!({ "entries": "[1]" })] {
        assert_ne!(q(&m, Card::Account, "auditNotes", json!({ "q": "rebindStep", "next": next.clone() })), json!("sign"), "{next}");
    }
}

#[test]
fn the_json_face_refuses_bent_questions() {
    let m = rig();
    for (card, part, b) in [
        (Card::Circle, "rewards", json!({ "q": "mine", "me": "G", "child": "K", "myChild": "yes" })),
        (Card::Circle, "rewards", json!({ "q": "day", "y": "2026", "m": 1, "d": 1 })),
        (Card::Circle, "familyMove", json!({ "q": "drops", "keys": "x" })),
        (Card::Account, "auditNotes", json!({ "q": "noteAdmits", "has": 1, "child": "K", "kategorie": "k", "aktion": "a" })),
        (Card::Account, "auditNotes", json!({ "q": "farewellDrops", "child": "K" })),
    ] {
        assert!(m.query(card, json!({ part: b.clone() })).is_err(), "{b}");
    }
}
