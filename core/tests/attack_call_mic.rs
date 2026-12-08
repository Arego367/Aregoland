//! Attacks on the microphone watch (4932r, `core/src/cards/app/call_mic.rs`).
//! A track that keeps going mute cannot make the call ask for microphones
//! without end — at most 3 per call; a look never acts for another call, for
//! an ended or idle call, for a track that is no longer the call's
//! microphone or unmuted again (an ended one is replaced, 6062); a hidden page never takes the
//! microphone (it waits to be shown); a fresh track never goes to a video
//! sender; malformed questions are refused, never a panic.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn try_ask(m: &AppModel, q: &str, a: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "callmic": { "q": q, "a": a.to_string() } })).map_err(|e| e.to_string())
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    try_ask(m, q, a).unwrap()
}

fn look(over: (&str, Value)) -> Value {
    let mut a = json!({ "sameCall": true, "state": "active", "muted": true, "ready": "live", "current": true, "hidden": false });
    a[over.0] = over.1;
    a
}

#[test]
fn never_microphones_without_end() {
    let m = core();
    let mut n = 0.0;
    while ask(&m, "again", json!({ "tries": n })) == json!(true) {
        n += 1.0;
        assert!(n <= 3.0);
    }
    assert_eq!(n, 3.0);
    assert!(try_ask(&m, "again", json!({ "tries": "0" })).is_err(), "a count must be a number");
}

#[test]
fn a_look_acts_only_for_this_live_call() {
    let m = core();
    assert_eq!(ask(&m, "look", look(("hidden", json!(false)))), json!("take"));
    for over in [("sameCall", json!(false)), ("state", json!("ended")), ("state", json!("idle")), ("muted", json!(false)), ("ready", json!("new")), ("current", json!(false))] {
        assert_eq!(ask(&m, "look", look(over.clone())), json!("stop"), "{over:?}");
    }
    // 6062: an ended capture (iOS after a CallKit report) is the microphone lost — muted or not.
    assert_eq!(ask(&m, "look", look(("ready", json!("ended")))), json!("take"), "an ended muted track is replaced");
    let ended = json!({ "sameCall": true, "state": "active", "muted": false, "ready": "ended", "current": true, "hidden": false });
    assert_eq!(ask(&m, "look", ended), json!("take"), "an ended unmuted track is replaced");
    let old = json!({ "sameCall": true, "state": "active", "muted": false, "ready": "ended", "current": false, "hidden": false });
    assert_eq!(ask(&m, "look", old), json!("stop"), "a replaced track that ends takes nothing");
    assert_eq!(ask(&m, "look", look(("hidden", json!(true)))), json!("waitVisible"), "a hidden page never takes the microphone");
    let both = json!({ "sameCall": false, "state": "active", "muted": true, "ready": "live", "current": true, "hidden": true });
    assert_eq!(ask(&m, "look", both), json!("stop"), "another call stops before the page is asked");
}

#[test]
fn a_fresh_track_never_goes_to_video() {
    let m = core();
    let kinds = json!([{ "sent": "video", "recv": "audio" }, { "recv": "video" }, { "sent": null, "recv": "audio" }]);
    assert_eq!(ask(&m, "sender", json!({ "oldSender": null, "kinds": kinds })), json!({ "tx": 2 }));
    assert_eq!(ask(&m, "sender", json!({ "oldSender": null, "kinds": [{ "sent": "video" }, { "recv": "video" }] })), json!(null));
    assert_eq!(ask(&m, "sender", json!({ "oldSender": 1, "kinds": [] })), json!({ "sender": 1 }));
}

#[test]
fn malformed_questions_are_refused() {
    let m = core();
    for (q, a) in [("again", json!({})), ("sender", json!({ "oldSender": null })), ("nope", json!({}))] {
        assert!(try_ask(&m, q, a.clone()).is_err(), "{q} {a}");
    }
    assert!(m.query(Card::App, json!({ "callmic": { "q": "graceMs", "a": "[]" } })).is_err());
    assert!(m.query(Card::App, json!({ "callmic": { "q": "graceMs", "a": "{}", "x": 1 } })).is_err());
}
