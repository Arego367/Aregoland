//! Attacks on the account card's pay and proof state parts (4455d). What an
//! attacker controls: the expiry a server answers (far in the past, no time
//! at all), the clock, the `proven` flag of every `auth_ok`, how often the
//! notice's button is pressed, and the shape of a question or an action.
//!
//! * Switched off, nothing is ever suspended or deleted, whatever the server
//!   says; switched on (the function the core asks with the switch), a text
//!   that is no time keeps the stored status — it never reads as a deletion.
//! * A server that refuses every proof meets no loop: only a press starts a
//!   reproof, a press while one runs restarts nothing, and the run ends.

use std::sync::Arc;

use aregoland_core::cards::account::pay::status;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: f64 = 1_794_042_000_000.0;
const DAY: f64 = 86_400_000.0;

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn iso(ms: f64) -> String {
    aregoland_core::transport::sync::json::iso(ms as i64)
}

#[test]
fn switched_off_nothing_is_ever_suspended() {
    let m = model();
    for expiry in [iso(NOW - 3650.0 * DAY), iso(NOW - 8.0 * DAY), "kaputt".into(), String::new()] {
        for current in [None, Some("suspended"), Some("deleted_pending")] {
            let mut q = json!({ "q": "status", "expiry": expiry, "now": NOW });
            if let Some(c) = current { q["current"] = json!(c); }
            assert_eq!(m.query(Card::Account, json!({ "pay": q })).unwrap(), json!("active"), "{expiry} {current:?}");
        }
    }
    assert_eq!(m.query(Card::Account, json!({ "pay": { "q": "constants" } })).unwrap()["enabled"], json!(false));
}

#[test]
fn switched_on_the_machine_steps_and_a_broken_time_never_deletes() {
    let s = |current: Option<&str>, expiry: &str| status(true, current, Some(expiry), NOW);
    assert_eq!(s(Some("trial"), &iso(NOW + DAY)), "trial");
    assert_eq!(s(Some("active"), &iso(NOW + DAY)), "active");
    assert_eq!(s(None, &iso(NOW - 6.0 * DAY)), "grace");
    assert_eq!(s(None, &iso(NOW - 7.0 * DAY)), "suspended");
    assert_eq!(s(None, &iso(NOW - 37.0 * DAY)), "deleted_pending");
    assert_eq!(s(Some("active"), "kaputt"), "active", "no time keeps the stored status");
    assert_eq!(s(None, "kaputt"), "trial");
    assert_eq!(status(true, Some("suspended"), None, NOW), "suspended");
}

fn act(m: &mut AppModel, a: Value) -> Value {
    m.act(Card::Account, json!({ "proofState": a })).unwrap()
}

#[test]
fn a_refusing_server_meets_no_loop() {
    let mut m = model();
    for i in 0..50 {
        let out = act(&mut m, json!({ "op": "note", "proven": false, "now": NOW + i as f64 }));
        assert_eq!(out["timer"], json!("keep"), "a refusal alone sets no timer");
    }
    let started = act(&mut m, json!({ "op": "request", "now": NOW }));
    assert_eq!(started["started"], json!(true));
    let again = act(&mut m, json!({ "op": "request", "now": NOW + 10.0 }));
    assert_eq!(again["started"], json!(false), "a press while running restarts nothing");
    assert_eq!(again["timer"], json!("keep"));
    let out = act(&mut m, json!({ "op": "timer", "then": "fail", "now": NOW + 75_000.0 }));
    assert_eq!(out["state"]["running"], json!(false), "the run ends");
    assert_eq!(out["state"]["failed"], json!(true));
    // A late timer of a run that ended does nothing.
    let late = act(&mut m, json!({ "op": "timer", "then": "finish", "now": NOW + 80_000.0 }));
    assert_eq!(late["notify"], json!(0));
}

#[test]
fn malformed_questions_and_actions_are_refused() {
    let mut m = model();
    assert!(m.act(Card::Account, json!({ "proofState": { "op": "note", "proven": false, "cause": "server", "now": NOW } })).is_err());
    assert!(m.act(Card::Account, json!({ "proofState": { "op": "timer", "then": "loop", "now": NOW } })).is_err());
    assert!(m.act(Card::Account, json!({ "proofState": { "op": "note", "proven": "no", "now": NOW } })).is_err());
    assert!(m.query(Card::Account, json!({ "pay": { "q": "is", "status": "active", "what": "free" } })).is_err());
    assert!(m.query(Card::Account, json!({ "pay": { "q": "status", "now": "today" } })).is_err());
    assert!(m.query(Card::Account, json!({ "pay": { "q": "trial", "now": 1e300 } })).is_err(), "a time past the range throws as toISOString did");
}
