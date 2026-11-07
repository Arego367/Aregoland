//! Attacks on the live line's beat (4454b, card 0 part `line`): what a
//! hostile or broken input could make of the waits, the ladder and the watch
//! list — a storm (no wait, or a wait past the cap), a stop (a line that is
//! never tried again), a family member pushed off the watch list, a contact
//! that is never watched, a shape the face takes for something else.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Value {
    match m.query(Card::App, json!({ "line": q })).unwrap() {
        Value::String(s) => serde_json::from_str(&s).unwrap(),
        other => panic!("not a text: {other}"),
    }
}

/// A random draw from outside `[0, 1]` — a native platform's own source gone
/// wrong — can neither push the wait past the cap nor make it a storm.
#[test]
fn no_draw_pushes_a_wait_past_the_cap_or_to_nothing() {
    let m = model();
    for random in [json!(-5), json!(0), json!(1), json!(7.5), json!(1e300), json!("NaN"), json!("Infinity"), json!("-Infinity")] {
        let Ok(r) = m.query(Card::App, json!({ "line": { "q": "reconnect", "failures": 0, "lifetimeMs": 0, "random": random } })) else {
            continue; // a name is no f64 for `random`: refused, never a guess
        };
        let _ = r;
        for failures in [0.0, 1.0, 5.0, 39.0, 40.0, 1e9, 1e300] {
            let got = ask(&m, json!({ "q": "reconnect", "failures": failures, "lifetimeMs": 0, "random": random }));
            let wait = got["waitMs"].as_f64().unwrap();
            assert!(wait <= 300_000.0, "random {random} failures {failures}: {wait} past the cap");
            assert!(wait >= 2_250.0, "random {random} failures {failures}: {wait} is a storm");
        }
    }
}

/// A line whose lifetime is no finite number never counts as stable: a
/// refused line cannot reset its own pause by reporting Infinity.
#[test]
fn a_lifetime_that_is_no_number_never_starts_over() {
    let m = model();
    for life in ["Infinity", "NaN", "-Infinity"] {
        let got = ask(&m, json!({ "q": "reconnect", "failures": 30, "lifetimeMs": life, "random": 1 }));
        assert_eq!(got["failures"], json!(31), "{life}");
        assert_eq!(got["waitMs"], json!(300_000), "{life}");
    }
    let refused = m.query(Card::App, json!({ "line": { "q": "reconnect", "failures": 30, "lifetimeMs": "Infinityx", "random": 1 } }));
    assert!(matches!(refused, Err(CoreError::Format(_))), "{refused:?}");
}

/// The ladder never stops and its pause never leaves its ceiling, however
/// far the count runs.
#[test]
fn the_ladder_never_stops_and_never_sleeps_past_its_ceiling() {
    let m = model();
    for attempts in [0.0, 4.0, 5.0, 6.0, 100.0, 1e6, 1e300] {
        for slow in [false, true] {
            let next = ask(&m, json!({ "q": "renegotiateNext", "attempts": attempts, "slow": slow }));
            assert!(next == "ladder" || next == "cleanup", "{attempts} {slow}: {next}");
            let delay = ask(&m, json!({ "q": "renegotiateDelay", "attempts": attempts, "slow": slow })).as_f64().unwrap();
            assert!((1_000.0..=900_000.0).contains(&delay), "{attempts} {slow}: {delay}");
        }
    }
}

/// A big group's burst stays inside the window, each room once.
#[test]
fn a_burst_of_rooms_stays_inside_the_window_each_once() {
    let m = model();
    let rooms: Vec<String> = (0..20_000).map(|i| format!("room-{}", i % 10_000)).collect();
    let plan = ask(&m, json!({ "q": "staggerPlan", "rooms": rooms }));
    let plan = plan.as_array().unwrap();
    assert_eq!(plan.len(), 10_000);
    assert_eq!(plan[0]["delayMs"], json!(0));
    assert!(plan.iter().all(|s| s["delayMs"].as_f64().unwrap() <= 2_500.0));
}

fn watch(m: &AppModel, family: &[&str], contacts: &[String], rotation: u64) -> (Vec<String>, u64) {
    let got = ask(
        m,
        json!({ "q": "watchList", "children": family, "guardians": [], "guardianDevices": [], "outboxTargets": [],
                "houseMembers": [], "contacts": contacts, "outboxSpaces": [], "rotation": rotation }),
    );
    let list: Value = serde_json::from_str(got["ret"].as_str().unwrap()).unwrap();
    let ids = list["watchIds"].as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_string()).collect();
    (ids, got["rotation"].as_u64().unwrap())
}

/// However many contacts there are — 20 000, more than the server takes a
/// hundred times over — the family stays at the head, and over the rounds
/// every contact gets its turn within the server's 200.
#[test]
fn every_contact_gets_its_turn_and_the_family_keeps_its_head() {
    let m = model();
    let family = ["kind-1", "kind-2"];
    let contacts: Vec<String> = (0..20_000).map(|i| format!("c{i}")).collect();
    let mut seen = std::collections::HashSet::new();
    let mut rotation = 0u64;
    let rounds = 20_000 / 198 + 1;
    for _ in 0..rounds {
        let (ids, next) = watch(&m, &family, &contacts, rotation);
        assert_eq!(&ids[..2], &family, "the family is pushed off the head");
        seen.extend(ids[2..200].iter().cloned());
        rotation = next;
    }
    assert_eq!(seen.len(), 20_000, "some contacts were never inside the server's 200");
}

/// The rotation handed back from a list that shrank cannot point past it.
#[test]
fn a_stale_rotation_cannot_break_the_list() {
    let m = model();
    let contacts: Vec<String> = (0..250).map(|i| format!("c{i}")).collect();
    let (ids, next) = watch(&m, &[], &contacts, u64::MAX);
    assert_eq!(ids.len(), 250);
    assert!(next < 250);
}

/// A question with a member the part does not know is refused, not guessed.
#[test]
fn an_unknown_member_is_refused() {
    let m = model();
    for q in [
        json!({ "q": "staggerDelay", "index": 1, "total": 2, "extra": 1 }),
        json!({ "q": "names", "x": 1 }),
        json!({ "q": "nope" }),
        json!({ "q": "watchList", "children": [], "guardians": [], "guardianDevices": [], "outboxTargets": [], "houseMembers": [["a"]], "contacts": [], "outboxSpaces": [], "rotation": 0 }),
    ] {
        let got = m.query(Card::App, json!({ "line": q.clone() }));
        assert!(matches!(got, Err(CoreError::Format(_))), "{q}: {got:?}");
    }
}
