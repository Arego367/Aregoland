//! The live line's beat against the web app's vectors (line-beat.json,
//! 4454b card 0 part `line`; writer `scripts/native-shared/vectors/line-beat.ts`,
//! written before the web ran it on the core): every step through the JSON
//! face gives the same text.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/line-beat.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> String {
    match m.query(Card::App, json!({ "line": q })).unwrap() {
        Value::String(s) => s,
        other => panic!("not a text: {other}"),
    }
}

/// A member that JavaScript left `undefined` is absent; JSON's null stays null for the `Option`s.
fn put(q: &mut Value, k: &str, v: &Value) {
    if !v.is_null() {
        q[k] = v.clone();
    }
}

#[test]
fn the_names_are_the_webs() {
    let v = vectors();
    let got: Value = serde_json::from_str(&ask(&model(), json!({ "q": "names" }))).unwrap();
    for part in ["reconnect", "stagger", "renegotiate"] {
        assert_eq!(got[part], v["names"][part], "{part}");
    }
}

#[test]
fn every_reconnect_wait_as_the_web_gave_it() {
    let v = vectors();
    let m = model();
    for s in v["reconnect"].as_array().unwrap() {
        for (i, st) in s["steps"].as_array().unwrap().iter().enumerate() {
            let mut q = json!({ "q": "reconnect", "failures": st["failures"], "lifetimeMs": st["lifetimeMs"], "random": st["random"] });
            for (k, from) in [("baseMs", "basisMs"), ("capMs", "deckelMs"), ("stableMs", "stabilMs")] {
                put(&mut q, k, &s["opt"][from]);
            }
            assert_eq!(ask(&m, q), st["ret"].as_str().unwrap(), "{} step {i}", s["label"]);
        }
    }
}

#[test]
fn the_stagger_as_the_web_gave_it() {
    let v = vectors();
    let m = model();
    for c in v["staggerDelay"].as_array().unwrap() {
        assert_eq!(ask(&m, json!({ "q": "staggerDelay", "index": c["index"], "total": c["total"] })), c["ret"].as_str().unwrap(), "{c}");
    }
    for c in v["prefer"].as_array().unwrap() {
        assert_eq!(ask(&m, json!({ "q": "preferRooms", "rooms": c["rooms"], "preferred": c["preferred"] })), c["ret"].as_str().unwrap(), "{c}");
    }
    for c in v["staggerPlan"].as_array().unwrap() {
        assert_eq!(ask(&m, json!({ "q": "staggerPlan", "rooms": c["rooms"] })), c["ret"].as_str().unwrap(), "{c}");
    }
}

#[test]
fn the_renegotiate_ladder_as_the_web_walked_it() {
    let v = vectors();
    let m = model();
    assert_eq!(ask(&m, json!({ "q": "renegotiateReset" })), v["reset"].as_str().unwrap());
    for s in v["renegotiate"].as_array().unwrap() {
        let (mut attempts, mut slow) = (s["start"]["attempts"].as_f64().unwrap(), s["start"]["slow"].as_bool().unwrap());
        for (i, st) in s["steps"].as_array().unwrap().iter().enumerate() {
            let delay: Value = serde_json::from_str(&ask(&m, json!({ "q": "renegotiateDelay", "attempts": attempts, "slow": slow }))).unwrap();
            attempts += 1.0;
            let next: Value = serde_json::from_str(&ask(&m, json!({ "q": "renegotiateNext", "attempts": attempts, "slow": slow }))).unwrap();
            let mut after = Value::Null;
            if next == "cleanup" {
                after = serde_json::from_str(&ask(&m, json!({ "q": "renegotiateAfterCleanup", "attempts": attempts, "slow": slow }))).unwrap();
                attempts = after["attempts"].as_f64().unwrap();
                slow = after["slow"].as_bool().unwrap();
            }
            let want: Value = serde_json::from_str(st["ret"].as_str().unwrap()).unwrap();
            let at = format!("{} step {i}", s["label"]);
            assert_eq!((&delay, &next, &after), (&want["delay"], &want["next"], &want["after"]), "{at}");
            assert_eq!(Some(attempts), want["attempts"].as_f64(), "{at}");
        }
    }
    for c in v["lateNotes"].as_array().unwrap() {
        assert_eq!(ask(&m, json!({ "q": "lateNote", "lateMs": c["lateMs"] })), c["ret"].as_str().unwrap(), "{c}");
    }
    for c in v["pauseNotes"].as_array().unwrap() {
        let mut q = json!({ "q": "pauseNote", "lineOpen": c["lineOpen"] });
        put(&mut q, "peersInRoom", &c["peersInRoom"]);
        assert_eq!(ask(&m, q), c["ret"].as_str().unwrap(), "{c}");
    }
    for c in v["roomPauseNotes"].as_array().unwrap() {
        let mut q = json!({ "q": "roomPauseNote", "roomJoined": c["roomJoined"] });
        put(&mut q, "rejection", &c["rejection"]);
        assert_eq!(ask(&m, q), c["ret"].as_str().unwrap(), "{c}");
    }
    for c in v["hangNotes"].as_array().unwrap() {
        let mut q = json!({ "q": "buildHangNote" });
        for k in ["channelState", "pcState", "step"] {
            put(&mut q, k, &c[k]);
        }
        assert_eq!(ask(&m, q), c["ret"].as_str().unwrap(), "{c}");
    }
}

#[test]
fn the_watch_list_as_the_web_made_it_with_its_rotation() {
    let v = vectors();
    let m = model();
    // The writer ran in a process of its own: the rotation starts at 0 and carries over every call.
    let mut rotation = 0u64;
    for st in v["watch"].as_array().unwrap() {
        let mut q = st["inputs"].clone();
        q["q"] = json!("watchList");
        q["rotation"] = json!(rotation);
        let got: Value = serde_json::from_str(&ask(&m, q)).unwrap();
        assert_eq!(got["ret"], st["ret"], "{}", st["label"]);
        rotation = got["rotation"].as_u64().unwrap();
    }
}
