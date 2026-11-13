//! Attacks on the stalled-outbox check's face (4454aj, card 0's part
//! `delivery`): a room that names no device, a clock that lies ahead, a check
//! that would come back as a rest, a last-seen in the future, an answer that
//! is no answer, shapes the face does not know.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const D: i64 = 24 * 60 * 60 * 1000;
const ME: &str = "aa11bb22cc33";
const P: &str = "111111aaaaaa";

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Result<Value, ()> {
    match m.query(Card::App, json!({ "delivery": q })) {
        Ok(Value::String(s)) => Ok(serde_json::from_str(&s).unwrap()),
        _ => Err(()),
    }
}

fn peer(seen: Value, deleted: bool, asked: bool) -> Value {
    json!([{ "peer": P, "seen": seen, "deleted": deleted, "asked": asked }])
}

/// Only a pair room's other part that is a device id waits — never I, never a name.
#[test]
fn only_a_device_waits() {
    let m = model();
    let rooms = json!([format!("{ME}:{ME}"), format!("{ME}:Mallory"), "group", format!("{ME}:"), format!("{P}:{ME}"), format!("{ME}:{P}"), format!("{P}:{ME}")]);
    assert_eq!(ask(&m, json!({ "q": "stallWaiting", "me": ME, "rooms": rooms })).unwrap(), json!([{ "peer": P, "rooms": [format!("{P}:{ME}"), format!("{ME}:{P}")] }]));
    assert_eq!(ask(&m, json!({ "q": "stallWaiting", "me": "", "rooms": [format!("{ME}:{P}")] })).unwrap(), json!([]));
}

/// A clock that lies ahead restarts now — it cannot make a stall come early or never.
#[test]
fn a_clock_ahead_restarts_now() {
    let m = model();
    let now = 10 * D;
    let ledger = json!({ P: { "since": now + 99 * D, "checkedAt": now - D } }).to_string();
    let plan = ask(&m, json!({ "q": "stallPlan", "ledger": ledger, "now": now, "peers": peer(Value::Null, false, false) })).unwrap();
    assert_eq!(plan["ask"], json!([]));
    assert_eq!(plan["save"], json!("write"));
    assert_eq!(serde_json::from_str::<Value>(plan["ledger"].as_str().unwrap()).unwrap(), json!({ P: { "since": now, "checkedAt": now - D } }));
    // A clock long past, without a check: asked.
    let ledger = json!({ P: { "since": now - 4 * D } }).to_string();
    let plan = ask(&m, json!({ "q": "stallPlan", "ledger": ledger, "now": now, "peers": peer(Value::Null, false, false) })).unwrap();
    assert_eq!((plan["ask"].clone(), plan["save"].clone()), (json!([P]), json!("keep")));
}

/// A check in the future or no number is no rest; a recent one is.
#[test]
fn only_a_true_check_rests() {
    let m = model();
    let now = 20 * D;
    for (checked, rests) in [(json!(now - D), true), (json!(now + D), false), (json!("x"), false), (json!(now - 7 * D), false), (json!(now - 7 * D + 1), true)] {
        let ledger = json!({ P: { "since": 0, "checkedAt": checked } }).to_string();
        let plan = ask(&m, json!({ "q": "stallPlan", "ledger": ledger, "now": now, "peers": peer(Value::Null, false, false) })).unwrap();
        assert_eq!(plan["ask"] == json!([]), rests, "{checked}");
    }
}

/// Seen in the future is not seen; seen inside three days is; marked or asked is never asked.
#[test]
fn seen_marked_asked() {
    let m = model();
    let now = 20 * D;
    let ledger = json!({ P: { "since": 0 } }).to_string();
    for (seen, deleted, asked, wanted) in [(json!(now + 1), false, false, true), (json!(now - 3 * D + 1), false, false, false), (json!(now - 3 * D), false, false, true), (Value::Null, true, false, false), (Value::Null, false, true, false)] {
        let plan = ask(&m, json!({ "q": "stallPlan", "ledger": ledger, "now": now, "peers": peer(seen.clone(), deleted, asked) })).unwrap();
        assert_eq!(plan["ask"] == json!([P]), wanted, "{seen} {deleted} {asked}");
    }
}

/// No answer notes nothing; any answer notes the check; only 410 says gone.
#[test]
fn only_410_is_gone() {
    let m = model();
    let ledger = json!({ P: { "since": 0 } }).to_string();
    let none = ask(&m, json!({ "q": "stallChecked", "ledger": ledger, "peer": P, "at": 5, "status": null })).unwrap();
    assert_eq!((none["save"].clone(), none["gone"].clone()), (json!("keep"), json!(false)));
    for (status, gone) in [(404, false), (200, false), (500, false), (410, true)] {
        let c = ask(&m, json!({ "q": "stallChecked", "ledger": ledger, "peer": P, "at": 5, "status": status })).unwrap();
        assert_eq!((c["save"].clone(), c["gone"].clone()), (json!("write"), json!(gone)), "{status}");
        assert_eq!(serde_json::from_str::<Value>(c["ledger"].as_str().unwrap()).unwrap(), json!({ P: { "since": 0, "checkedAt": 5 } }));
    }
    // Nothing waits any more: the ledger goes.
    let plan = ask(&m, json!({ "q": "stallPlan", "ledger": ledger, "now": 1, "peers": [] })).unwrap();
    assert_eq!(plan["save"], json!("remove"));
}

/// Shapes the face does not know are refused, not guessed.
#[test]
fn the_face_refuses_what_it_does_not_know() {
    let m = model();
    for q in [
        json!({ "q": "stallPlan", "ledger": 7, "now": 1, "peers": [] }),
        json!({ "q": "stallPlan", "ledger": null, "now": "1", "peers": [] }),
        json!({ "q": "stallPlan", "ledger": null, "now": 1, "peers": [{ "peer": P, "seen": "2026-01-01", "deleted": false, "asked": false }] }),
        json!({ "q": "stallPlan", "ledger": null, "now": 1, "peers": [{ "peer": P, "seen": null, "deleted": 0, "asked": false }] }),
        json!({ "q": "stallPlan", "ledger": null, "now": 1, "peers": [{ "peer": P, "seen": null, "deleted": false, "asked": false, "x": 1 }] }),
        json!({ "q": "stallChecked", "ledger": "{}", "peer": P, "at": 1, "status": "410" }),
        json!({ "q": "stallWaiting", "me": ME, "rooms": [1] }),
        json!({ "q": "stallNames", "x": 1 }),
        json!({ "q": "stallNext" }),
    ] {
        assert!(ask(&m, q.clone()).is_err(), "{q}");
    }
}
