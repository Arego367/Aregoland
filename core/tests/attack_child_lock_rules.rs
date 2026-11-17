//! Attacks on card 2's child lock rules (cover 4456, piece 4456au): an unsaved
//! child status always keeps the lock; only the server's explicit yes makes a
//! child, never a truthy look-alike; a non-child is never hard-locked or
//! screened; below 16 nothing unlocks reachability, from 16 only a confirmed
//! age does; a locked child sees no contact its guardian did not approve, even
//! under a house's id; the JSON face refuses bent questions.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn q(m: &AppModel, b: Value) -> Value {
    m.query(Card::Account, json!({ "guardianLock": b })).unwrap()
}

#[test]
fn an_unsaved_status_keeps_the_lock_and_only_an_explicit_yes_makes_a_child() {
    let m = rig();
    for server in [json!(false), json!(null), json!("true"), json!(1)] {
        assert_eq!(q(&m, json!({ "q": "childAccount", "unsaved": true, "local": false, "server": server.clone() })), json!(true), "{server}");
        assert_eq!(q(&m, json!({ "q": "childAccount", "unsaved": false, "local": false, "server": server.clone() })), json!(false), "{server}");
    }
}

#[test]
fn the_limits_hold_at_every_level() {
    let m = rig();
    let limit = |what: &str, child: bool, level: f64, eudi: bool| q(&m, json!({ "q": "limit", "what": what, "f": { "child": child, "level": level, "eudi": eudi } }));
    for level in [0.0, 6.0] {
        assert_eq!(limit("locked", false, level, false), json!(false), "no child, no lock");
        assert_eq!(limit("locked", true, level, true), json!(true));
    }
    for level in [0.0, 6.0, 12.0, 15.9] {
        assert_eq!(limit("selfUnlock", true, level, true), json!(false), "{level}: nothing unlocks below 16");
        assert_eq!(limit("inPersonOnly", true, level, true), json!(true));
    }
    assert_eq!(limit("selfUnlock", false, 18.0, false), json!(false), "an unconfirmed age never unlocks");
    assert_eq!(limit("screened", false, 0.0, false), json!(false), "a non-child is never screened");
}

#[test]
fn a_locked_child_sees_no_contact_it_was_not_given() {
    let mut m = rig();
    m.act(Card::Account, json!({ "guardianLock": { "op": "approve", "id": "OK" } })).unwrap();
    let entries = json!([{ "id": "X", "kind": "contact" }, { "id": "OK", "kind": "contact" }, { "id": "X", "kind": "Room" }, { "id": 5, "kind": "contact" }, { "kind": "contact" }]);
    assert_eq!(q(&m, json!({ "q": "lockKeep", "locked": true, "entries": entries })), json!([1]));
}

#[test]
fn the_json_face_refuses_bent_questions() {
    let m = rig();
    for b in [
        json!({ "q": "childAccount", "unsaved": "yes", "local": false }),
        json!({ "q": "childAccount", "unsaved": false }),
        json!({ "q": "limit", "what": "nope", "f": { "level": 1 } }),
        json!({ "q": "limit", "what": "locked", "f": { "level": "6" } }),
        json!({ "q": "limit", "what": "locked", "f": { "level": 6, "more": 1 } }),
        json!({ "q": "lockKeep", "locked": 1, "entries": [] }),
    ] {
        assert!(m.query(Card::Account, json!({ "guardianLock": b.clone() })).is_err(), "{b}");
    }
}
