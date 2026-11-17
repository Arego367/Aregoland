//! Attacks on card 2's small guardian rules (cover 4456, piece 4456bt): an
//! alias not proven to be the same account never lends its family round to the
//! witnessed set, nor does an empty one; nothing is witnessed for no child; a
//! switch value cannot overwrite who sent the body in the signed string's
//! place; only non-empty texts are asked about; the JSON face refuses bent
//! questions.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn q(m: &AppModel, part: &str, b: Value) -> Value {
    m.query(Card::Account, json!({ part: b })).unwrap()
}

#[test]
fn only_the_child_and_its_proven_aliases_lend_their_guardians() {
    let m = rig();
    let f = json!({ "child": "K", "me": null, "own": [], "keys": [
        { "id": "K", "proven": true, "round": ["G1"], "consents": [] },
        { "id": "X", "proven": false, "round": ["EVIL"], "consents": ["EVIL2"] },
        { "id": "", "proven": true, "round": ["EVIL3"], "consents": [] },
        { "id": "K", "proven": true, "round": ["EVIL4"], "consents": [] },
        { "id": "Y", "proven": "true", "round": ["EVIL5"], "consents": [] },
    ] });
    assert_eq!(q(&m, "guardianNotes", json!({ "q": "witnessed", "f": f })), json!(["G1"]));
    assert_eq!(q(&m, "guardianNotes", json!({ "q": "witnessed", "f": { "child": "", "me": "ME", "own": ["O"], "keys": [] } })), json!([]));
}

#[test]
fn the_body_keeps_its_signature_and_time_last() {
    let m = rig();
    let out = q(&m, "guardianAdmission", json!({ "q": "switchesBody", "child": "K", "parent": "G", "values": "{\"signature\":\"forged\",\"timestamp\":\"x\"}", "signature": "real", "timestamp": "T" }));
    let body: Value = serde_json::from_str(out.as_str().unwrap()).unwrap();
    assert_eq!((body["signature"].clone(), body["timestamp"].clone()), (json!("real"), json!("T")));
}

#[test]
fn only_non_empty_texts_are_asked_about() {
    let m = rig();
    assert_eq!(q(&m, "guardianNotes", json!({ "q": "claimCandidates", "claimed": [["G1"], { "id": "G2" }, 7, "", "G3"] })), json!(["G3"]));
}

#[test]
fn the_json_face_refuses_bent_questions() {
    let m = rig();
    for (part, b) in [
        ("guardianNotes", json!({ "q": "witnessed" })),
        ("guardianNotes", json!({ "q": "claimCandidates", "claimed": "G1" })),
        ("childAliases", json!({ "q": "firstWithValue", "aliases": [1], "held": [] })),
        ("childAliases", json!({ "q": "cloudId", "now": "5", "rand": "x" })),
        ("guardianAdmission", json!({ "q": "switchesBody", "child": "K", "parent": "G", "values": "{", "signature": "s", "timestamp": "t" })),
        ("guardianMirror", json!({ "q": "scopeSpaces", "raw": 5 })),
    ] {
        assert!(m.query(Card::Account, json!({ part: b.clone() })).is_err(), "{b}");
    }
}
