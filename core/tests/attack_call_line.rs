//! Attacks on the line states and incoming tracks (4932t,
//! `core/src/cards/app/call_line.rs`). A call is never shown running before
//! the line is secured — an ICE path alone never lifts it where the engine
//! knows the connection state (5285); a look-alike state (case, empty) makes
//! no event; a peer's second stream never takes over the call's sound — a
//! video on a stream other than the microphone's is the screen, kept out of
//! the call, and without a known microphone stream nothing is a screen;
//! malformed questions are refused, never a panic.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn try_ask(m: &AppModel, q: &str, a: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "callline": { "q": q, "a": a.to_string() } })).map_err(|e| e.to_string())
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    try_ask(m, q, a).unwrap()
}

#[test]
fn never_running_before_the_line_is_secured() {
    let m = core();
    for conn in ["new", "connecting", "disconnected", "failed", "closed", ""] {
        for ice in ["connected", "completed"] {
            assert_eq!(ask(&m, "ice", json!({ "ice": ice, "conn": conn })), json!(false), "{conn}/{ice}");
            assert_eq!(ask(&m, "secured", json!({ "ice": ice, "conn": conn })), json!(false), "{conn}/{ice}");
        }
    }
    assert_eq!(ask(&m, "ice", json!({ "ice": "connected", "conn": "connected" })), json!(true));
    assert_eq!(ask(&m, "ice", json!({ "ice": "checking", "conn": "connected" })), json!(false), "an ICE step down never lifts");
    assert_eq!(ask(&m, "ice", json!({ "ice": "completed" })), json!(true), "an engine without connection state goes by ICE");
}

#[test]
fn a_look_alike_state_makes_no_event() {
    let m = core();
    for s in ["Connected", "CONNECTED", "connected ", "", "fail", "disconnect"] {
        assert_eq!(ask(&m, "conn", json!({ "conn": s }))["event"], json!(null), "{s}");
    }
    assert_eq!(ask(&m, "conn", json!({ "conn": "connected" })), json!({ "event": "mediaConnected", "lookDirect": true }));
}

#[test]
fn a_second_stream_never_takes_the_calls_sound() {
    let m = core();
    let t = |kind: &str, stream: Value, main: Value| ask(&m, "track", json!({ "kind": kind, "stream": stream, "main": main }));
    assert_eq!(t("video", json!("s2"), json!("s1")), json!({ "main": "s1", "screen": true }));
    assert_eq!(t("video", json!("s1"), json!("s1")), json!({ "main": "s1", "screen": false }), "the camera on the microphone's stream");
    assert_eq!(t("video", json!("s2"), json!(null)), json!({ "main": null, "screen": false }), "no known microphone stream: no screen");
    assert_eq!(t("audio", json!("s2"), json!("s1")), json!({ "main": "s2", "screen": false }), "the microphone names the main stream");
    assert_eq!(t("audio", json!(""), json!("s1")), json!({ "main": "s1", "screen": false }), "an empty id names nothing");
    assert_eq!(t("Video", json!("s2"), json!("s1"))["screen"], json!(false));
}

#[test]
fn malformed_questions_are_refused() {
    let m = core();
    assert!(try_ask(&m, "nope", json!({})).is_err());
    assert!(m.query(Card::App, json!({ "callline": { "q": "conn", "a": "[]" } })).is_err());
    assert!(m.query(Card::App, json!({ "callline": { "q": "conn", "a": "{}", "x": 1 } })).is_err());
}
