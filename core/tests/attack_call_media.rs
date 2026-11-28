//! Attacks on the in-call media changes (4932q, `core/src/cards/app/call_media.rs`).
//! A child's device never shares its screen (FSK below 16, whatever else
//! holds — 5043); nothing switches outside an active call or without a line;
//! the camera never takes a screen's transceiver, own or the other's, nor a
//! stopped one; turning the camera off never makes a line send; the other
//! side's screen is never kept on a transceiver that no longer receives or
//! a track that ended; a peer answering with crossing offers cannot make us
//! offer without end — at most 3 re-offers, each after 200–800 ms; we step
//! back only from our own open offer; malformed questions are refused,
//! never a panic.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn try_ask(m: &AppModel, q: &str, a: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "callmedia": { "q": q, "a": a.to_string() } })).map_err(|e| e.to_string())
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    try_ask(m, q, a).unwrap()
}

#[test]
fn a_child_never_shares_its_screen() {
    let m = core();
    for fsk in [json!(0), json!(6), json!(12), json!(15), json!(15.9), json!(null), json!("18"), json!([18])] {
        assert_eq!(ask(&m, "screenGate", json!({ "pc": true, "state": "active", "sharing": false, "custom": true, "supported": true, "fsk": fsk })), json!(false), "{fsk}");
    }
    assert_eq!(ask(&m, "screenGate", json!({ "pc": true, "state": "active", "sharing": false, "custom": true, "supported": false, "fsk": 16 })), json!(true));
    for (k, v) in [("pc", json!(false)), ("state", json!("connecting")), ("sharing", json!(true))] {
        let mut a = json!({ "pc": true, "state": "active", "sharing": false, "custom": false, "supported": true, "fsk": 18 });
        a[k] = v;
        assert_eq!(ask(&m, "screenGate", a), json!(false), "{k}");
    }
    assert_eq!(ask(&m, "screenGate", json!({ "pc": true, "state": "active", "sharing": false, "custom": false, "supported": false, "fsk": 18 })), json!(false), "unsupported default capture");
}

#[test]
fn the_camera_never_takes_a_screens_line() {
    let m = core();
    let txs = json!([
        { "kind": "video", "cur": "sendrecv", "ownScreen": true },
        { "kind": "video", "cur": "recvonly", "theirScreen": true },
        { "kind": "video", "cur": "stopped" },
        { "kind": "audio", "cur": "sendrecv" },
        { "kind": "video", "cur": "inactive" },
    ]);
    assert_eq!(ask(&m, "cameraTx", json!({ "txs": txs })), json!(4));
    assert_eq!(ask(&m, "cameraTx", json!({ "txs": [{ "kind": "video", "ownScreen": 1 }, { "kind": "Video" }] })), json!(null));
    for dir in ["sendrecv", "sendonly", "recvonly", "inactive"] {
        let p = ask(&m, "cameraDir", json!({ "on": false, "tx": true, "dir": dir }));
        assert!(p["dir"].is_null() || p["dir"] == json!("recvonly") || p["dir"] == json!("inactive"), "{dir}: off never sends: {p}");
    }
    for state in ["ringing", "connecting", "incoming", "ended", "idle"] {
        assert_eq!(ask(&m, "cameraGate", json!({ "pc": true, "state": state, "stream": true })), json!(false), "{state}");
    }
}

#[test]
fn a_dead_screen_is_never_kept() {
    let m = core();
    for (cur, live, want) in [("recvonly", true, "keep"), ("sendrecv", true, "keep"), ("sendonly", true, "drop"), ("inactive", true, "drop"), ("stopped", true, "drop"), ("recvonly", false, "drop")] {
        assert_eq!(ask(&m, "remoteScreen", json!({ "pc": true, "track": true, "found": true, "cur": cur, "live": live })), json!(want), "{cur} {live}");
    }
    assert_eq!(ask(&m, "remoteScreen", json!({ "pc": true, "track": true, "found": false, "cur": "recvonly", "live": true })), json!("drop"));
}

#[test]
fn crossing_offers_never_make_us_offer_without_end() {
    let m = core();
    let open = json!([{ "kind": "video", "cur": "sendrecv", "mid": null, "hasTrack": true }]);
    let mut n = 0;
    while ask(&m, "reoffer", json!({ "signaling": "stable", "txs": open, "reoffers": n })) == json!(true) {
        n += 1;
        assert!(n <= 3, "re-offers without end");
    }
    assert_eq!(n, 3);
    for r in [0.0, 0.5, 0.999_999] {
        let ms = ask(&m, "reofferDelay", json!({ "r": r })).as_f64().unwrap();
        assert!((200.0..800.0).contains(&ms), "{r}: {ms}");
    }
    assert_eq!(ask(&m, "reoffer", json!({ "signaling": "have-local-offer", "txs": open, "reoffers": 0 })), json!(false), "never mid-negotiation");
    assert_eq!(ask(&m, "glare", json!({ "signaling": "have-remote-offer" })), json!(false), "never from their offer");
    assert_eq!(ask(&m, "glare", json!({ "signaling": "have-local-offer" })), json!(true));
}

#[test]
fn malformed_questions_are_refused() {
    let m = core();
    for (q, a) in [("cameraTx", json!({})), ("reoffer", json!({ "signaling": "stable", "txs": {} })), ("nope", json!({}))] {
        assert!(try_ask(&m, q, a.clone()).is_err(), "{q} {a}");
    }
    assert!(m.query(Card::App, json!({ "callmedia": { "q": "glare", "a": "[]" } })).is_err());
    assert!(m.query(Card::App, json!({ "callmedia": { "q": "glare", "a": "{}", "x": 1 } })).is_err());
}
