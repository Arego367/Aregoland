//! The in-call media changes against the web app's vectors (call-media.json,
//! 4932q; writer `scripts/native-shared/vectors/call-media.ts`, written from
//! `call-manager.ts` before its media rules ran on the core). Every step is
//! one method run on a stand-in manager over a fake peer connection; here
//! each step's decisions are asked of card App's part `callmedia` from the
//! step's case as the adapter hands them in, and the web's recorded calls
//! must follow them exactly: a refused gate makes no call at all, the
//! camera's transceiver is the one that takes the track (else a new track is
//! added), a direction turns only as the core says, an offer goes, waits or
//! is skipped as it says, the other's screen stays or goes, a re-offer is
//! timed only when it says and after its delay, a rollback only on glare.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/call-media.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "callmedia": { "q": q, "a": a.to_string() } })).unwrap()
}

fn has(calls: &[Value], k: &str) -> bool {
    calls.iter().any(|c| c[0] == json!(k))
}

fn find<'a>(calls: &'a [Value], k: &str) -> Option<&'a Value> {
    calls.iter().find(|c| c[0] == json!(k))
}

/// The transceivers as the adapter hands them in (the writer's defaults filled).
fn txs(c: &Value, sharing: bool, their: Option<&str>) -> Vec<Value> {
    c["txs"].as_array().cloned().unwrap_or_default().iter().enumerate().map(|(i, t)| {
        let mid = if t.get("mid").is_some() { t["mid"].clone() } else { json!(i.to_string()) };
        json!({
            "kind": t["kind"],
            "cur": t.get("cur").cloned().unwrap_or(json!("sendrecv")),
            "dir": t.get("dir").cloned().unwrap_or(json!("sendrecv")),
            "mid": mid,
            "hasTrack": t["sendTrack"].is_string(),
            "ownScreen": sharing && t["sendTrack"] == json!("myScreen"),
            "theirScreen": their.is_some_and(|x| t["recvTrack"] == json!(x)),
        })
    }).collect()
}

#[test]
fn every_step_follows_the_cores_decisions() {
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 75);
    let m = core();
    let mut seen = std::collections::BTreeMap::<String, usize>::new();
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let f = s["fn"].as_str().unwrap();
        let c: Value = serde_json::from_str(s["case"].as_str().unwrap()).unwrap();
        let calls: Vec<Value> = serde_json::from_str(s["calls"].as_str().unwrap()).unwrap();
        let ret = s["ret"].as_str();
        let state = c.get("state").cloned().unwrap_or(json!("active"));
        let pc = c["pc"] != json!(false);
        let sharing = c["sharing"] == json!(true);
        let their = c["theirScreen"]["track"].as_str();
        let signaling = c.get("signaling").cloned().unwrap_or(json!("stable"));
        let t = txs(&c, sharing, their);
        let cam_tx = ask(&m, "cameraTx", json!({ "txs": t }));
        // The offer as the adapter asks it, at its first look.
        let offer_first = ask(&m, "offerNow", json!({ "samePc": true, "signaling": signaling }));
        match f {
            "setCamera" => {
                let on = name.starts_with("camera on");
                let gate = ask(&m, "cameraGate", json!({ "pc": pc, "state": state, "stream": c["stream"] != json!(false) }));
                if gate != json!(true) {
                    assert!(calls.is_empty() && ret == Some("false"), "{name}: gate refused, nothing done");
                    continue;
                }
                let dir = cam_tx.as_u64().map(|i| t[i as usize]["dir"].clone()).unwrap_or(Value::Null);
                let plan = ask(&m, "cameraDir", json!({ "on": on, "tx": !cam_tx.is_null(), "dir": dir }));
                if ret == Some("true") || find(&calls, "replaceTrack").is_some() || has(&calls, "addTrack") {
                    match plan["way"].as_str().unwrap() {
                        "replace" | "remove" => assert_eq!(find(&calls, "replaceTrack").map(|c| c[1].clone()), Some(cam_tx.clone()), "{name}: the camera's transceiver"),
                        "add" => assert!(has(&calls, "addTrack") && !has(&calls, "replaceTrack"), "{name}: a new track"),
                        _ => assert!(!has(&calls, "replaceTrack"), "{name}: no transceiver touched"),
                    }
                }
                let turned = find(&calls, "direction").map(|c| c[2].clone()).unwrap_or(Value::Null);
                let swapped = c["swapOn"].is_string() && ret == Some("false");
                if !swapped && !c["camera"].is_string() {
                    assert_eq!(turned, plan["dir"], "{name}: the direction");
                }
                if ret == Some("true") {
                    assert_eq!(has(&calls, "createOffer"), offer_first == json!("offer"), "{name}: the offer");
                }
            }
            "startScreenShare" => {
                let gate = ask(&m, "screenGate", json!({
                    "pc": pc, "state": state, "sharing": sharing, "custom": c["custom"] != json!(false),
                    "supported": c["supported"] != json!(false), "fsk": c.get("fsk").cloned().unwrap_or(json!(18)),
                }));
                if gate != json!(true) {
                    assert!(calls.is_empty() && ret == Some("false"), "{name}: gate refused, nothing done");
                    continue;
                }
                assert!(has(&calls, "capture"), "{name}: the picker opens");
                let capture = c["capture"].as_str().unwrap_or("ok");
                if capture == "ok" || capture == "none" {
                    let after_state = c["stateOn"]["to"].clone();
                    let keep = ask(&m, "screenKeep", json!({
                        "track": capture == "ok", "samePc": c["swapOn"] != json!("capture"),
                        "state": if after_state.is_string() { after_state } else { state.clone() }, "sharing": sharing,
                    }));
                    assert_eq!(has(&calls, "addTrack"), keep == json!(true), "{name}: the screen goes out");
                    if keep == json!(true) && c["addTrack"] != json!("fail") {
                        assert_eq!(ret, Some("true"), "{name}");
                        assert_eq!(has(&calls, "createOffer"), offer_first == json!("offer"), "{name}: the offer");
                    }
                }
            }
            "checkRemoteScreen" => {
                let tx = t.iter().find(|x| x["theirScreen"] == json!(true));
                let way = ask(&m, "remoteScreen", json!({
                    "pc": pc, "track": their.is_some(), "found": tx.is_some(),
                    "cur": tx.map_or(Value::Null, |x| x["cur"].clone()), "live": c["theirScreen"]["live"] != json!(false),
                }));
                assert_eq!(has(&calls, "emitScreen"), way == json!("drop"), "{name}: the other's screen");
            }
            "offerMediaChange" => {
                let other = name.contains("another line");
                let first = ask(&m, "offerNow", json!({ "samePc": !other, "signaling": signaling }));
                match first.as_str().unwrap() {
                    "skip" => assert!(calls.is_empty(), "{name}: skipped"),
                    "wait" => {
                        assert!(!calls.iter().take(2).any(|c| c[0] == json!("createOffer")), "{name}: waits first");
                        assert_eq!(has(&calls, "listen"), c["waiting"] != json!(true), "{name}: one waiter per line");
                    }
                    "offer" => {
                        assert!(has(&calls, "createOffer"), "{name}: offers");
                        let swapped = c["swapOn"] == json!("createOffer");
                        let sig = c.get("signalingAfterOffer").cloned().unwrap_or(json!("stable"));
                        let again = ask(&m, "offerNow", json!({ "samePc": !swapped, "signaling": sig }));
                        let made = c["offer"] != json!("fail");
                        assert_eq!(has(&calls, "act"), made && again == json!("offer"), "{name}: the offer made");
                    }
                    other => panic!("{other}"),
                }
            }
            "checkMediaNegotiated" => {
                let sig = if pc { signaling.clone() } else { Value::Null };
                let go = ask(&m, "reoffer", json!({ "signaling": sig, "txs": t, "reoffers": c.get("reoffers").cloned().unwrap_or(json!(0)) }));
                let timer = find(&calls, "timer");
                assert_eq!(timer.is_some() && pc, go == json!(true), "{name}: the re-offer");
                if let Some(tm) = timer {
                    let ms = tm[1].as_f64().unwrap();
                    let r = (ms - 200.0) / 600.0;
                    assert_eq!(ask(&m, "reofferDelay", json!({ "r": r })), json!(ms as u64), "{name}: the delay");
                    assert!((200.0..800.0).contains(&ms), "{name}: {ms}");
                }
            }
            "renegotiate" => {
                let glare = ask(&m, "glare", json!({ "signaling": signaling }));
                let rolled = calls.iter().any(|c| c[0] == json!("local") && c[1] == json!("rollback"));
                assert_eq!(rolled, glare == json!(true), "{name}: the step back");
            }
            other => panic!("{name}: fn {other}"),
        }
        *seen.entry(f.to_string()).or_default() += 1;
    }
    assert_eq!(seen.len(), 6, "{seen:?}");
}
