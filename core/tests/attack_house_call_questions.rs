//! Attacks on the house call's questions (4014g,
//! `core/src/cards/house/call_questions.rs`). Any participant can send key
//! shares, and the server relays what it is given: a holder may try to slip in
//! its own key, a frame of another call or a half question may arrive, a
//! snapshot may be flooded, a question may be a megabyte long. The device must
//! take a key only with the server's fingerprint, act only on whole frames of
//! its own call, and stay bounded.

use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};
use std::sync::Arc;

const SP: &str = "space-0123456789abcdef";

fn ask(m: &AppModel, op: &str, args: Value) -> Result<Value, CoreError> {
    let mut q = Map::new();
    q.insert("q".into(), json!(op));
    q.insert("clock".into(), json!("0"));
    q.insert("answers".into(), json!({}));
    for (k, v) in args.as_object().unwrap() {
        q.insert(k.clone(), json!(v.to_string()));
    }
    Ok(match m.query(Card::House, json!({ "roles": q }))? {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        other => other,
    })
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn wq(id: &str) -> Value {
    json!({ "id": id, "sealed": { "v": 1, "iv": "aQ==", "ct": "Yw==" }, "keyId": "k", "by": null, "anon": true, "mine": false, "status": "open", "now": false, "votes": 0, "voted": false, "at": 1 })
}

/// A holder cannot slip in another key: only 32 bytes with the server's fingerprint, and never over a held key.
#[test]
fn a_forged_key_share_is_not_taken() {
    let m = model();
    let real = vec![7u8; 32];
    let fp = ask(&m, "callQaKeyId", json!({ "key": real })).unwrap();
    assert_eq!(fp.as_str().unwrap().len(), 64);
    let take = |key: Value, current: &Value, have: bool| ask(&m, "callQaKeyTake", json!({ "key": key, "current": current, "haveKey": have })).unwrap();
    assert_eq!(take(json!(real), &fp, false), json!(true));
    assert_eq!(take(json!(vec![8u8; 32]), &fp, false), json!(false), "another key under the call's fingerprint");
    assert_eq!(take(json!(vec![7u8; 31]), &fp, false), json!(false), "too short");
    let mut long = real.clone();
    long.push(0);
    assert_eq!(take(json!(long), &fp, false), json!(false), "too long");
    assert_eq!(take(json!(real), &fp, true), json!(false), "a key is already held");
    assert_eq!(take(json!(real), &json!(null), false), json!(false), "no key in use");
    // 256 wraps to 0 as a Uint8Array does — still not the key of seven-bytes.
    assert_eq!(take(json!(vec![263u32; 32]), &fp, false), json!(true));
    // A share for another fingerprint is not even opened.
    assert_eq!(ask(&m, "callQaShareGate", json!({ "haveKey": false, "keyId": "other", "current": fp })).unwrap(), json!(false));
}

/// Only whole frames of this call take a path.
#[test]
fn foreign_and_half_frames_do_nothing() {
    let m = model();
    let route = |msg: Value| ask(&m, "callQaFrame", json!({ "msg": msg, "spaceId": SP, "destroyed": false })).unwrap();
    assert_eq!(route(json!({ "type": "space_call_qa_question", "spaceId": "other", "question": wq("q") })), json!(null));
    assert_eq!(route(json!({ "type": "space_call_qa_question", "question": wq("q") })), json!(null));
    assert_eq!(route(json!({ "type": "space_call_qa_question", "spaceId": SP, "question": { "id": "q", "sealed": "x", "status": "open", "votes": 0 } })), json!(null));
    assert_eq!(route(json!({ "type": "space_call_qa_question", "spaceId": SP, "question": { "id": "q", "sealed": {}, "status": "open", "votes": "1" } })), json!(null));
    assert_eq!(route(json!({ "type": "space_call_qa_key_share", "spaceId": SP, "fromId": "d", "keyId": 1, "sealed": {} })), json!(null));
    assert_eq!(route(json!({ "type": "space_call_qa_refused", "spaceId": SP, "reason": "TOO_MANY" })), json!(null));
    assert_eq!(route(json!({ "type": "space_call_qa_question", "spaceId": SP, "question": wq("q") })), json!("question"));
    assert_eq!(ask(&m, "callQaFrame", json!({ "msg": { "type": "space_call_qa_meta", "spaceId": SP }, "spaceId": SP, "destroyed": true })).unwrap(), json!(null), "after the call");
}

/// A meta frame naming another key never lets my claim stand in for it, and a reset drops the held key.
#[test]
fn a_meta_frame_cannot_swap_the_key() {
    let m = model();
    let plan = |msg: Value, st: Value| ask(&m, "callQaMeta", json!({ "msg": msg, "st": st })).unwrap();
    let p = plan(json!({ "keyId": "theirs" }), json!({ "keyId": null, "haveKey": false, "claimedKeyId": "mine", "outbox": 1, "wire": 0 }));
    assert_eq!(p["key"], json!("drop"));
    assert_eq!(p["dropClaimed"], json!(true));
    assert_eq!(p["arrived"], json!(false));
    assert_eq!(p["requestKey"], json!(true));
    let p = plan(json!({ "keyId": "k", "reset": true }), json!({ "keyId": "k", "haveKey": true, "claimedKeyId": null, "outbox": 0, "wire": 4 }));
    assert_eq!((p["key"].clone(), p["arrived"].clone(), p["requestKey"].clone()), (json!("drop"), json!(false), json!(false)));
    // A fingerprint that is no string is no key.
    let p = plan(json!({ "keyId": 5 }), json!({ "keyId": null, "haveKey": false, "claimedKeyId": null, "outbox": 1, "wire": 0 }));
    assert_eq!((p["keyId"].clone(), p["claimNew"].clone()), (json!(null), json!(true)));
}

/// Over-long and flooded input stays bounded: 500 units per text, one entry per id, linear time.
#[test]
fn long_and_flooded_input_stays_bounded() {
    let m = model();
    let mega = "x".repeat(1_000_000);
    assert_eq!(ask(&m, "callQaAskText", json!({ "text": mega })).unwrap().as_str().unwrap().len(), 500);
    let body = json!({ "t": mega }).to_string();
    assert_eq!(ask(&m, "callQaOpened", json!({ "plain": body })).unwrap().as_str().unwrap().len(), 500);
    let t = Instant::now();
    let flood: Vec<Value> = (0..20_000).map(|i| wq(&format!("q{}", i % 5000))).collect();
    let kept = ask(&m, "callQaSnapshot", json!({ "questions": flood })).unwrap();
    assert_eq!(kept.as_array().unwrap().len(), 5000);
    let texts: Vec<Value> = (0..5000).map(|i| json!([format!("q{i}"), "t"])).collect();
    let view = ask(&m, "callQaView", json!({ "questions": kept, "texts": texts, "approval": false, "refused": null })).unwrap();
    assert_eq!(view["questions"].as_array().unwrap().len(), 5000);
    assert!(t.elapsed() < Duration::from_secs(60), "took {:?}", t.elapsed());
    // At most 8 shares wait, at most 5 requests go.
    assert_eq!(ask(&m, "callQaSharePark", json!({ "pending": 8 })).unwrap(), json!(false));
    assert_eq!(ask(&m, "callQaRequestTick", json!({ "tries": 5, "haveKey": false, "keyId": "k", "destroyed": false })).unwrap(), json!(false));
}
