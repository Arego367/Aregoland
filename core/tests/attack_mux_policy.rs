//! Attacks on the shared signaling line's policy (4454c, card 0 part `line`,
//! questions `mux*`): a storm of reconnects or joins, a wait that sleeps past
//! its step, a follow-up that never ends, a lasting no that is asked again,
//! a re-sign loop, a room joined that nobody here may speak in, a shape the
//! face takes for something else.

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

const DRAWS: [f64; 6] = [-5.0, 0.0, 0.5, 0.999_999, 1.0, 9.0];
const COUNTS: [f64; 7] = [-3.0, 0.0, 1.0, 4.0, 5.0, 1e6, 1e300];

/// Whatever the count and the draw, a wait stays between half its step and
/// the step: no storm of lines that fell together, no line that sleeps past 30 s.
#[test]
fn no_wait_storms_or_oversleeps() {
    let m = model();
    for attempts in COUNTS {
        for random in DRAWS {
            let r = ask(&m, json!({ "q": "muxReconnect", "attempts": attempts, "random": random }));
            let d = r["delayMs"].as_f64().unwrap();
            assert!((500.0..=30_000.0).contains(&d), "reconnect {attempts} {random}: {d}");
            let j = ask(&m, json!({ "q": "muxJoinWait", "attempts": attempts, "random": random })).as_f64().unwrap();
            assert!((5_000.0..=60_000.0).contains(&j), "join {attempts} {random}: {j}");
        }
    }
}

/// The follow-up after `full` always ends — for the default table, a test's
/// own, an empty one and any count.
#[test]
fn the_follow_up_after_full_always_ends() {
    let m = model();
    for delays in [json!([10_000, 20_000, 40_000, 60_000, 90_000]), json!([1]), json!([])] {
        let len = delays.as_array().unwrap().len() as f64;
        for attempts in [len, len + 1.0, 1e300] {
            let got = ask(&m, json!({ "q": "muxFullRetry", "attempts": attempts, "delays": delays, "random": 0.5 }));
            assert!(got.is_null(), "{delays} {attempts}: {got}");
        }
    }
}

/// A lasting no — or anything that only looks like `full` — is never followed
/// up and never asked again on an occasion.
#[test]
fn a_lasting_no_is_never_asked_again() {
    let m = model();
    for reason in ["not_a_member", "room_id_too_long", "", "FULL", "full ", "proof_required", "rejected"] {
        let v = ask(&m, json!({ "q": "muxRejected", "reason": reason, "room": true, "registered": true, "reproved": true }));
        assert_eq!(v["followUp"], json!(false), "{reason}");
        let again = ask(&m, json!({ "q": "muxRetryRejected", "destroyed": false, "registered": true, "joined": false, "reason": reason,
            "pending": false, "retrying": false, "lineOpen": true }));
        assert_eq!(again, json!(false), "{reason}");
    }
}

/// `proof_required` re-signs once per room; a second refusal is kept, not signed again.
#[test]
fn no_re_sign_loop() {
    let m = model();
    let v = ask(&m, json!({ "q": "muxRejected", "reason": "proof_required", "room": true, "registered": true, "reproved": true }));
    assert_eq!((v["reprove"].clone(), v["keep"].clone()), (json!(false), json!(true)));
    let none = ask(&m, json!({ "q": "muxRejected", "reason": "proof_required", "room": false, "registered": false, "reproved": false }));
    assert_eq!(none["reprove"], json!(false), "a refusal without a room re-signs nothing");
}

/// An occasion never joins a room nobody on this device may speak in, never
/// doubles a signature still running — not even when the clock went back —
/// and never touches a joined room or one with its join on the way.
#[test]
fn an_occasion_joins_only_what_it_may() {
    let m = model();
    let rooms = json!([
        { "room": "foreign", "joined": false, "pending": false, "signingAt": null, "reason": null, "mayJoin": false },
        { "room": "signing", "joined": false, "pending": false, "signingAt": 1_000_000, "reason": null, "mayJoin": true },
        { "room": "future", "joined": false, "pending": false, "signingAt": 9e15, "reason": "proof_required", "mayJoin": true },
        { "room": "joined", "joined": true, "pending": false, "signingAt": null, "reason": "proof_required", "mayJoin": true },
        { "room": "pending", "joined": false, "pending": true, "signingAt": null, "reason": null, "mayJoin": true },
    ]);
    let plan = ask(&m, json!({ "q": "muxUnproven", "destroyed": false, "lineOpen": true, "now": 1_000_000 + 29_999, "occasion": "x", "rooms": rooms }));
    assert_eq!(plan, json!([]));
}

/// A member a shape does not know is refused — in the question and inside its rooms.
#[test]
fn an_unknown_member_is_refused() {
    let m = model();
    for q in [
        json!({ "q": "muxReconnect", "attempts": 0, "random": 0.5, "base": 1 }),
        json!({ "q": "muxNames", "x": 1 }),
        json!({ "q": "muxUnproven", "destroyed": false, "lineOpen": true, "now": 0, "occasion": "x",
                "rooms": [{ "room": "r", "joined": false, "pending": false, "signingAt": null, "reason": null, "mayJoin": true, "evil": 1 }] }),
        json!({ "q": "muxOccasionNote", "occasion": "x", "suspended": false, "readyState": 1, "reconnectPlanned": false,
                "rooms": [], "pending": 0, "signing": 0, "lock": { "state": "held", "asked": false, "x": 1 }, "listening": true }),
        json!({ "q": "muxRejected", "reason": 7, "room": true, "registered": true, "reproved": false }),
    ] {
        let got = m.query(Card::App, json!({ "line": q.clone() }));
        assert!(matches!(got, Err(CoreError::Format(_))), "{q}: {got:?}");
    }
}
