//! 5937 (6:P27): the house's plain fields by their own edit stamps. The
//! founder edits the description offline; an admin's strictly newer state
//! (a chat made meanwhile) must not take it back — not at the founder, and
//! the founder's edit must win at the admin when it is shown there, also on
//! a not-newer sync. Forged stamps must not pin a value.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const T0: i64 = 1_796_472_000_000;
const OLD: &str = "2026-12-05T10:00:00.000Z";
const NEW: &str = "2026-12-05T11:00:00.000Z";
const NOW: &str = "2026-12-05T12:00:00.000Z";

fn model() -> AppModel {
    let now = Arc::new(AtomicI64::new(T0));
    let store = Arc::new(MemoryStore::default());
    let cx = Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now.load(Ordering::SeqCst)) };
    AppModel::new(cx)
}

/// Asks until done; `may(group)` answers for the web.
fn line(op: &str, args: Value, may: impl Fn(&str) -> bool) -> Value {
    let m = model();
    let mut answers = Map::new();
    loop {
        let q = json!({ "q": op, "args": args.to_string(), "answers": Value::Object(answers.clone()) });
        let done = m.query(Card::House, json!({ "line": q })).unwrap();
        let Some(need) = done.get("need").filter(|_| done.is_object()) else { return done };
        for n in need.as_array().unwrap() {
            assert_eq!(n["fn"], "may");
            let field: String = serde_json::from_str(n["args"][0].as_str().unwrap()).unwrap();
            answers.insert(n["key"].as_str().unwrap().to_string(), json!(may(&field)));
        }
    }
}

fn takes(v: &Value, f: &str) -> bool {
    v["take"].as_array().unwrap().iter().any(|x| x == f)
}

#[test]
fn the_founders_offline_edit_survives_an_admins_newer_state() {
    let v = line("plainFieldsPick", json!({
        "local": { "name": "Haus", "description": "Haus 2", "fieldStamps": { "description": NEW } },
        "incoming": { "name": "Haus", "description": "Haus" },
        "fallbackTake": true, "now": NOW,
    }), |_| true);
    assert!(!takes(&v, "description"), "the admin's older description must not come back: {v}");
    assert!(takes(&v, "name"));
    assert_eq!(v["ownNewer"], true, "the founder must show his kept edit");
    assert_eq!(v["stamps"]["description"], NEW);
}

#[test]
fn the_admin_takes_the_founders_edit_from_a_not_newer_sync() {
    let v = line("plainFieldsPick", json!({
        "local": { "description": "Haus" },
        "incoming": { "description": "Haus 2", "fieldStamps": { "description": NEW } },
        "fallbackTake": false, "now": NOW,
    }), |_| true);
    assert!(takes(&v, "description"), "{v}");
    assert_eq!(v["ownNewer"], false);
}

#[test]
fn an_older_edit_loses_to_a_newer_one_both_ways() {
    let v = line("plainFieldsPick", json!({
        "local": { "description": "b", "fieldStamps": { "description": NEW } },
        "incoming": { "description": "a", "fieldStamps": { "description": OLD } },
        "fallbackTake": true, "now": NOW,
    }), |_| true);
    assert!(!takes(&v, "description"));
    assert_eq!(v["ownNewer"], true);
}

#[test]
fn a_sender_without_the_right_never_sets_the_field() {
    let v = line("plainFieldsPick", json!({
        "local": { "description": "a" },
        "incoming": { "description": "b", "fieldStamps": { "description": NEW } },
        "fallbackTake": true, "now": NOW,
    }), |g| g != "identity");
    assert!(!takes(&v, "description"), "{v}");
    assert_eq!(v["ownNewer"], false);
}

#[test]
fn a_forged_future_stamp_does_not_pin_the_value() {
    let v = line("plainFieldsPick", json!({
        "local": { "description": "a" },
        "incoming": { "description": "b", "fieldStamps": { "description": "2999-01-01T00:00:00.000Z" } },
        "fallbackTake": true, "now": NOW,
    }), |_| true);
    assert_eq!(v["stamps"]["description"], NOW, "a stamp from the future counts as now: {v}");
    let w = line("plainFieldsPick", json!({
        "local": { "description": "a", "fieldStamps": { "description": "2999-01-01T00:00:00.000Z" } },
        "incoming": { "description": "b", "fieldStamps": { "description": NEW } },
        "fallbackTake": false, "now": NOW,
    }), |_| true);
    assert!(!takes(&w, "description") || w["stamps"]["description"] == NEW);
}

#[test]
fn junk_stamps_count_as_none() {
    let v = line("plainFieldsPick", json!({
        "local": { "description": "a", "fieldStamps": { "description": "gestern", "evil": NEW } },
        "incoming": { "description": "b", "fieldStamps": { "description": 7 } },
        "fallbackTake": false, "now": NOW,
    }), |_| true);
    assert!(!takes(&v, "description"));
    assert_eq!(v["stamps"], Value::Null, "only well-formed stamps of known fields are kept: {v}");
}

#[test]
fn a_local_edit_is_stamped_once() {
    let v = line("plainFieldStamps", json!({
        "before": { "description": "a", "name": "H" },
        "after": { "description": "a 2", "name": "H" },
        "now": NOW,
    }), |_| true);
    assert_eq!(v, json!({ "description": NOW }));
    let same = line("plainFieldStamps", json!({
        "before": { "description": "a", "fieldStamps": { "description": OLD } },
        "after": { "description": "a", "fieldStamps": { "description": OLD } },
        "now": NOW,
    }), |_| true);
    assert_eq!(same, json!({ "description": OLD }));
}
