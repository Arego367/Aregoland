//! Attacks on the door's face (4454af, card 0's part `delivery`): a held
//! device of the same person sent to before the anchor filed it, an id handed
//! in where the door asked for none, a delivery driven past its end or
//! after it was dropped, a server-relay kind through the door, shapes the face
//! does not know.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn act(m: &mut AppModel, a: Value) -> Result<Value, ()> {
    match m.act(Card::App, json!({ "delivery": a })) {
        Ok(Value::String(s)) => Ok(serde_json::from_str(&s).unwrap()),
        _ => Err(()),
    }
}

const ALL: &str = r#"{"ensure":true,"park":true,"unpark":true,"awaitSpread":true,"note":true,"wake":true,"mirror":false}"#;

fn t(d: &str, anchor: bool) -> Value {
    json!({ "deviceId": d, "roomId": format!("me:{d}"), "isMain": true, "isAnchor": anchor })
}

/// Start a message to Anna's two devices (one person) and drive the main door
/// with sends taken; every `mint` is answered with `ob-<device>`.
fn start(m: &mut AppModel) -> (Value, Vec<String>, Value) {
    let mut r = act(m, json!({ "op": "doorStart", "kind": "message", "targets": [t("anna-1", true), t("anna-2", false)], "same": [["anna-1", "anna-2"]],
        "acknowledges": ["anna-1", "anna-2"], "receiptId": null, "revoke": false, "has": serde_json::from_str::<Value>(ALL).unwrap(), "now": 0 })).unwrap();
    let door = r["door"].clone();
    let mut log = Vec::new();
    let mut holds = Value::Null;
    loop {
        if let Some(h) = r.get("holds") {
            holds = h.clone();
        }
        let s = &r["step"];
        let what = s["do"].as_str().unwrap().to_string();
        let who = s["target"]["deviceId"].as_str().unwrap_or("").to_string();
        log.push(format!("{what} {who}"));
        if what == "finished" {
            break;
        }
        let answer = match what.as_str() {
            "send" => json!(true),
            "mint" => json!(format!("ob-{who}")),
            _ => Value::Null,
        };
        r = act(m, json!({ "op": "doorNext", "door": door, "answer": answer, "now": 0 })).unwrap();
    }
    (door, log, holds)
}

/// The second device of the person waits for the anchor's proof: no send to it
/// in the delivery, a hold instead — and a filing hold unparks it, never sends.
#[test]
fn the_held_device_waits_for_the_anchors_proof() {
    let mut m = model();
    let (_, log, holds) = start(&mut m);
    assert!(!log.iter().any(|l| l == "send anna-2"), "{log:?}");
    let h = holds[0]["hold"].clone();
    assert_eq!(holds[0]["held"][0]["deviceId"], json!("anna-2"));
    let mut r = act(&mut m, json!({ "op": "holdNext", "hold": h, "answer": null, "now": 0 })).unwrap();
    let mut seen = Vec::new();
    loop {
        let what = r["step"]["do"].as_str().unwrap().to_string();
        seen.push(what.clone());
        if what == "finished" {
            break;
        }
        let answer = if what == "awaitSpread" || what == "unpark" { json!(true) } else { Value::Null };
        r = act(&mut m, json!({ "op": "holdNext", "hold": h, "answer": answer, "now": 0 })).unwrap();
    }
    assert_eq!(seen, vec!["awaitSpread", "unpark", "released", "finished"]);
    assert!(act(&mut m, json!({ "op": "holdNext", "hold": h, "answer": null, "now": 0 })).is_err(), "a finished hold is gone");
}

/// An id comes only where the door asked for one, and it is the id the target parks with.
#[test]
fn ids_only_where_the_door_asked() {
    let mut m = model();
    let s = act(&mut m, json!({ "op": "doorStart", "kind": "message", "targets": [t("p2", true)], "same": [], "acknowledges": ["p2"],
        "receiptId": null, "revoke": false, "has": serde_json::from_str::<Value>(ALL).unwrap(), "now": 0 })).unwrap();
    let door = s["door"].clone();
    assert_eq!(s["step"]["do"], json!("ensure"));
    assert!(act(&mut m, json!({ "op": "doorNext", "door": door, "answer": "ob-sneaked", "now": 0 })).is_err(), "nobody asked for an id");
    let r = act(&mut m, json!({ "op": "doorNext", "door": door, "answer": null, "now": 0 })).unwrap();
    assert_eq!(r["step"]["do"], json!("mint"));
    let r = act(&mut m, json!({ "op": "doorNext", "door": door, "answer": "ob-x", "now": 0 })).unwrap();
    assert_eq!((r["step"]["do"].clone(), r["step"]["ack"].clone()), (json!("park"), json!("ob-x")), "the target parks with the id handed in");
    assert!(act(&mut m, json!({ "op": "doorNext", "door": door, "answer": "", "now": 0 })).is_err(), "an empty id is none");
}

/// A delivery is over when it is over: no step after its end or after a drop.
#[test]
fn no_step_after_the_end() {
    let mut m = model();
    let (door, log, _) = start(&mut m);
    assert_eq!(log.last().unwrap(), "finished ");
    assert!(act(&mut m, json!({ "op": "doorNext", "door": door, "answer": null, "now": 0 })).is_err());
    let s = act(&mut m, json!({ "op": "doorStart", "kind": "task", "targets": [t("p2", true)], "same": [], "acknowledges": [],
        "receiptId": null, "revoke": false, "has": {}, "now": 0 })).unwrap();
    act(&mut m, json!({ "op": "doorDrop", "door": s["door"] })).unwrap();
    assert!(act(&mut m, json!({ "op": "doorNext", "door": s["door"], "answer": null, "now": 0 })).is_err());
}

/// What does not go through this door, and shapes the face does not know, are refused.
#[test]
fn the_face_refuses_what_it_does_not_know() {
    let mut m = model();
    for a in [
        json!({ "op": "doorStart", "kind": "space", "targets": [], "has": {}, "now": 0 }),
        json!({ "op": "doorStart", "kind": "nope", "targets": [], "has": {}, "now": 0 }),
        json!({ "op": "doorStart", "kind": "message", "targets": [], "has": { "teleport": true }, "now": 0 }),
        json!({ "op": "doorStart", "kind": "message", "targets": [{ "deviceId": "x" }], "has": {}, "now": 0 }),
        json!({ "op": "doorStart", "kind": "message", "targets": [], "has": {}, "now": 0, "extra": 1 }),
        json!({ "op": "doorNext", "door": 999, "answer": null, "now": 0 }),
        json!({ "op": "doorNext", "door": 1, "answer": "yes", "now": 0 }),
    ] {
        assert!(act(&mut m, a.clone()).is_err(), "{a}");
    }
}
