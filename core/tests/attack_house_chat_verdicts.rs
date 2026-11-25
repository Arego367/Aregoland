//! Attacks on the house chat's verdicts and the house images' load passes
//! (5201h, `core/src/cards/house/space_chats.rs`, `house_images.rs`): a
//! forger who skips a check, strips the second signature, sends a key-less
//! message to dodge the checks, pushes garbage under a valid key, or keeps a
//! house image changing to spin the loader. None may reach `valid`, park
//! garbage for three days or loop forever.

mod people_rig;

use aregoland_core::viewmodel::{AppModel, Card};
use people_rig::*;
use serde_json::{json, Map, Value};

fn ask(m: &AppModel, op: &str, args: Value) -> Value {
    let mut answers = Map::new();
    for _ in 0..5 {
        let mut q = Map::new();
        q.insert("q".into(), json!(op));
        q.insert("clock".into(), json!("0"));
        q.insert("answers".into(), Value::Object(answers.clone()));
        for (k, v) in args.as_object().unwrap() {
            q.insert(k.clone(), json!(v.to_string()));
        }
        let v = m.query(Card::House, json!({ "roles": q })).unwrap_or_else(|e| panic!("{op}: {e}"));
        if let Some(need) = v.get("need").filter(|_| v.is_object()) {
            for n in need.as_array().unwrap() {
                answers.insert(n["key"].as_str().unwrap().into(), Value::Null);
            }
            continue;
        }
        return match v {
            Value::String(t) => serde_json::from_str(&t).unwrap(),
            other => other,
        };
    }
    panic!("{op}: still asking");
}

fn signed(o: Value) -> Value {
    let mut m = json!({ "id": "m", "channelId": "ch", "authorId": "a", "timestamp": "2026-11-20T10:00:00.000Z", "sig": "c2ln", "sig2": "c2ln", "senderPublicKeyJwk": { "kty": "EC" } });
    for (k, v) in o.as_object().unwrap() {
        if v.is_null() {
            m.as_object_mut().unwrap().remove(k);
        } else {
            m[k] = v.clone();
        }
    }
    m
}

#[test]
fn no_check_can_be_skipped() {
    let r = rig();
    let next = |msg: &Value, passed: Value, failed: bool| ask(&r.m, "verifyNext", json!({ "msg": msg, "passed": passed, "failed": failed }));
    let m = signed(json!({}));
    // Claiming later checks passed does not skip the earlier ones.
    assert_eq!(next(&m, json!(["sig", "sig2"]), false), json!("key"));
    assert_eq!(next(&m, json!(["key", "sig2"]), false), json!("sig"));
    assert_eq!(next(&m, json!(["key", "sig"]), false), json!("sig2"));
    // Look-alike names count for nothing; a failure ends it at once.
    assert_eq!(next(&m, json!(["Key", "key ", "sig"]), false), json!("key"));
    assert_eq!(next(&m, json!(["key", "sig", "sig2"]), true), json!("invalid"));
    assert_eq!(next(&m, json!("key,sig,sig2"), false), json!("key"), "a text is no list");
}

#[test]
fn stripping_or_bending_the_second_signature() {
    let r = rig();
    let next = |msg: Value| ask(&r.m, "verifyNext", json!({ "msg": msg, "passed": ["key", "sig"], "failed": false }));
    assert_eq!(next(signed(json!({ "sig2": null }))), json!("invalid"), "after the cut-over sig2 is required");
    for bent in [json!(5), json!({}), json!(true), json!(["c2ln"])] {
        assert_eq!(next(signed(json!({ "sig2": bent.clone() }))), json!("invalid"), "{bent}");
    }
    assert_eq!(next(signed(json!({ "sig2": null, "timestamp": "irgendwann" }))), json!("invalid"), "a time that does not parse is no old message");
    assert_eq!(next(signed(json!({ "sig2": null, "timestamp": "2026-10-19T23:59:59.999Z" }))), json!("valid"), "a message from before the cut-over");
}

#[test]
fn a_keyless_message_is_never_valid() {
    let r = rig();
    // Without sig or key the verdict is `unsigned` whatever the caller claims passed.
    for o in [json!({ "sig": null }), json!({ "senderPublicKeyJwk": null }), json!({ "sig": "" }), json!({ "senderPublicKeyJwk": 0 })] {
        assert_eq!(ask(&r.m, "verifyNext", json!({ "msg": signed(o.clone()), "passed": ["key", "sig", "sig2"], "failed": false })), json!("unsigned"), "{o}");
    }
}

#[test]
fn garbage_under_a_key_is_not_parked() {
    let r = rig();
    // The own key opening garbage is a failure (not kept for three days); an own key that does not open waits.
    assert_eq!(ask(&r.m, "decryptOutcome", json!({ "key": "own", "outcome": "payload" })), json!("failed"));
    assert_eq!(ask(&r.m, "decryptOutcome", json!({ "key": "own", "outcome": "error" })), json!("missing_key"));
    // The author's key: any failure is a failure; a bent outcome too.
    for o in ["payload", "error", "", "OK"] {
        assert_eq!(ask(&r.m, "decryptOutcome", json!({ "key": "received", "outcome": o })), json!("failed"), "{o:?}");
    }
    // A sealed block that is empty or false is no sealed message.
    for enc in [json!(""), json!(false), json!(null), json!(0)] {
        assert_eq!(ask(&r.m, "decryptKey", json!({ "msg": { "id": "m", "enc": enc }, "received": true, "own": true })), json!("not_encrypted"), "{enc}");
    }
}

#[test]
fn a_changing_image_cannot_spin_the_loader() {
    let r = rig();
    for pass in 3..8 {
        assert_eq!(ask(&r.m, "imgPassAgain", json!({ "pass": pass, "superseded": true, "rerun": true })), json!(false), "pass {pass}");
    }
    // The backoff grows to an hour and stays there; a bent count starts over at one.
    let b = ask(&r.m, "imgBackoff", json!({ "failures": 40, "now": 0 }));
    assert_eq!(b, json!({ "failures": 41, "notBefore": 3_600_000 }));
    assert_eq!(ask(&r.m, "imgBackoff", json!({ "failures": null, "now": 5 })), json!({ "failures": 1, "notBefore": 60_005 }));
    // A clock before the wait's end waits, also far before.
    assert_eq!(ask(&r.m, "imgMayTry", json!({ "notBefore": 60_000, "now": -1e15 })), json!(false));
    assert_eq!(ask(&r.m, "imgFailure", json!({ "kind": "Permanent" })), json!("backoff"), "only the web's permanent class marks for good");
}
