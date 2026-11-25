//! Attacks on the house chat's file transfer rules (5201g,
//! `core/src/cards/house/chat_files.rs`): a peer who answers first with
//! garbage, a second peer mixing into a running stream, a flood of made-up
//! requester ids, a requester who keeps asking to jump the queue, a body
//! bigger than a chunk and bent numbers. None may lock out the real holder,
//! starve the others or keep a transfer alive forever.

mod people_rig;

use aregoland_core::viewmodel::{AppModel, Card};
use people_rig::*;
use serde_json::{json, Map, Value};

fn ask(m: &AppModel, op: &str, args: Value) -> Value {
    let mut q = Map::new();
    q.insert("q".into(), json!(op));
    q.insert("clock".into(), json!("0"));
    q.insert("answers".into(), json!({}));
    for (k, v) in args.as_object().unwrap() {
        q.insert(k.clone(), json!(v.to_string()));
    }
    match m.query(Card::House, json!({ "roles": q })).unwrap_or_else(|e| panic!("{op}: {e}")) {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        other => other,
    }
}

#[test]
fn garbage_first_locks_nobody_out() {
    let r = rig();
    // Pinning is asked only after a chunk opened: before that the pin is free for the real holder.
    assert_eq!(ask(&r.m, "transferPin", json!({ "pinned": null, "sender": "dev-real" })), json!({ "take": true, "pin": "dev-real" }));
    // Once pinned, no second peer mixes in — also not one whose id differs only in case or space.
    for other in ["dev-Real", "dev-real ", "", "aregoland"] {
        assert_eq!(ask(&r.m, "transferPin", json!({ "pinned": "dev-real", "sender": other }))["take"], json!(false), "{other:?}");
        assert_eq!(ask(&r.m, "transferChunkGate", json!({ "excluded": false, "pinned": "dev-real", "sender": other, "outsider": false })), json!(false), "{other:?}");
    }
    // An excluded peer stays out even before anybody is pinned; an outsider always.
    assert_eq!(ask(&r.m, "transferChunkGate", json!({ "excluded": true, "pinned": null, "sender": "dev-x", "outsider": false })), json!(false));
    assert_eq!(ask(&r.m, "transferChunkGate", json!({ "excluded": false, "pinned": "dev-x", "sender": "dev-x", "outsider": true })), json!(false));
    // A body bigger than one chunk is refused, a bent length too.
    assert_eq!(ask(&r.m, "transferChunkBody", json!({ "length": 14001, "max": 14000 })), json!(false));
    assert_eq!(ask(&r.m, "transferChunkBody", json!({ "length": 1e300, "max": 14000 })), json!(false));
}

#[test]
fn no_transfer_lives_forever() {
    let r = rig();
    // Asking again ends: the tries grow by one per silence, past the last it gives up.
    let mut tries = json!(0);
    let mut asks = 0;
    loop {
        let got = ask(&r.m, "transferIdle", json!({ "sinceChunk": 9000, "idleMs": 8000, "tries": tries, "max": 3 }));
        tries = got["tries"].clone();
        if got["action"] == "fail" {
            break;
        }
        asks += 1;
        assert!(asks <= 3, "still asking");
    }
    assert_eq!(asks, 3);
    assert_eq!(ask(&r.m, "transferGap", json!({ "tries": 4, "max": 3 })), json!("fail"));
    assert_eq!(ask(&r.m, "transferFingerprint", json!({ "failures": 4, "max": 3, "disposed": false })), json!("fail"));
    // A clock that went back does not count as silence.
    assert_eq!(ask(&r.m, "transferIdle", json!({ "sinceChunk": -5000, "idleMs": 8000, "tries": 2, "max": 3 }))["action"], json!("rearm"));
}

#[test]
fn made_up_requesters_and_queue_jumpers() {
    let r = rig();
    // A flood of new ids: past the memory the oldest key goes, a known key never evicts.
    let cool = |last: Value, size: i64, known: bool| ask(&r.m, "transferCooldown", json!({ "last": last, "now": 10_000, "cooldown": 2000, "size": size, "known": known }));
    assert_eq!(cool(Value::Null, 256, false), json!({ "serve": true, "evict": true }));
    assert_eq!(cool(Value::Null, 255, false), json!({ "serve": true, "evict": false }));
    assert_eq!(cool(json!(9_000), 256, true), json!({ "serve": false, "evict": false }), "inside the cooldown nothing changes");
    assert_eq!(cool(json!(20_000), 1, true)["serve"], json!(false), "a last serve in the future holds back");
    // The queue keeps one place per requester and file; a full queue drops its oldest.
    let q: Vec<Value> = (0..32).map(|i| json!([format!("dev-{i}"), "f"])).collect();
    let place = |queue: &Vec<Value>, who: &str, cont: bool| ask(&r.m, "transferWantPlace", json!({ "queue": queue, "requester": who, "msgId": "f", "continuation": cont }));
    assert_eq!(place(&q, "dev-new", false), json!({ "replace": null, "push": true, "dropOldest": true }));
    assert_eq!(place(&q, "dev-3", false), json!({ "replace": 3, "push": false, "dropOldest": false }), "asking again keeps the place, not a second one");
    assert_eq!(place(&q, "dev-3", true), json!({ "replace": null, "push": false, "dropOldest": false }), "our continuation never overrides its own ask");
    // A turn ends only when others wait.
    assert_eq!(ask(&r.m, "transferTurnEnds", json!({ "idx": 1_000_000, "from": 0, "slice": 400, "waiting": false })), json!(false));
    assert_eq!(ask(&r.m, "transferTurnEnds", json!({ "idx": 400, "from": 0, "slice": 400, "waiting": true })), json!(true));
    // Never this device's own want; an id that only looks like it is another device.
    assert_eq!(ask(&r.m, "transferWantGate", json!({ "requester": "dev-me", "me": "dev-me", "outsider": false })), json!(false));
    assert_eq!(ask(&r.m, "transferWantGate", json!({ "requester": "dev-me ", "me": "dev-me", "outsider": false })), json!(true));
}
