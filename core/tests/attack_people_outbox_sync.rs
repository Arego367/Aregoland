//! Attacks on the outbox's travel to the own devices (4458aa, 4351d): a
//! pairing's reverse leg and a further identity's job never leave this
//! device, this device's own stamps never travel, and a sister's copy can
//! neither plant a broken job nor shorten a deadline.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

const OUTBOX: &str = "aregoland_contact_outbox";

fn ask(r: &Rig, q: Value) -> Value {
    r.ask("outbox", q).unwrap()
}

#[test]
fn what_belongs_to_this_device_never_travels() {
    let r = rig();
    r.raw(OUTBOX, &json!(json!([
        { "kind": "sym-pairing", "targetDeviceId": "a", "queuedAt": 1 },
        { "kind": "contact-request", "targetDeviceId": "b", "queuedAt": 1, "fromIdentityId": "P1" },
        { "kind": "contact-request", "targetDeviceId": "c", "queuedAt": 1, "wokeAt": 5, "ohneAuskunftAt": 5, "toldAt": 5, "recipientPublicKeyJwk": { "kty": "EC" } },
    ]).to_string()));
    let t = ask(&r, json!({ "q": "travelling" }));
    assert_eq!(t, json!("[{\"kind\":\"contact-request\",\"targetDeviceId\":\"c\",\"queuedAt\":1}]"));
    assert_eq!(ask(&r, json!({ "q": "syncOf", "item": "{\"kind\":\"sym-pairing\",\"targetDeviceId\":\"a\",\"queuedAt\":1}" }))["id"], json!(""));
    assert_eq!(ask(&r, json!({ "q": "travels", "item": "{\"kind\":\"contact-share\",\"fromIdentityId\":\"x\"}" })), json!(false));
}

#[test]
fn a_sisters_copy_plants_nothing_broken_and_never_shortens_a_deadline() {
    let r = rig();
    for bad in ["null", "5", "{\"kind\":\"sym-pairing\",\"targetDeviceId\":\"a\",\"queuedAt\":1}", "{\"kind\":\"contact-request\",\"targetDeviceId\":\"\",\"queuedAt\":1}", "{\"kind\":\"contact-request\",\"targetDeviceId\":\"a\",\"queuedAt\":\"1\"}"] {
        assert_eq!(ask(&r, json!({ "q": "adopt", "item": bad }))["do"], json!("none"), "{bad}");
    }
    r.raw(OUTBOX, &json!(json!([{ "kind": "contact-request", "targetDeviceId": "a", "queuedAt": 1, "triesUntil": 100 }]).to_string()));
    let shorter = ask(&r, json!({ "q": "adopt", "item": "{\"kind\":\"contact-request\",\"targetDeviceId\":\"a\",\"queuedAt\":1,\"triesUntil\":50}" }));
    assert_eq!(shorter["do"], json!("none"));
    let later = ask(&r, json!({ "q": "adopt", "item": "{\"kind\":\"contact-request\",\"targetDeviceId\":\"a\",\"queuedAt\":1,\"triesUntil\":700000000}" }));
    assert_eq!(later["do"], json!("restart"));
    // A sister's end names one job; a malformed id ends none.
    assert_eq!(ask(&r, json!({ "q": "forget", "potId": "|a" })), Value::Null);
    assert_eq!(ask(&r, json!({ "q": "forget", "potId": "contact-share|a" }))["present"], json!(false));
}

#[test]
fn the_mirror_sends_a_change_once_and_a_removal_once() {
    let r = rig();
    r.raw(OUTBOX, &json!(json!([{ "kind": "contact-request", "targetDeviceId": "a", "queuedAt": 1 }]).to_string()));
    let m1 = ask(&r, json!({ "q": "mirror", "mirrored": [] }));
    assert_eq!(m1["upsert"].as_array().unwrap().len(), 1);
    let m2 = ask(&r, json!({ "q": "mirror", "mirrored": m1["entries"] }));
    assert!(m2["upsert"].as_array().unwrap().is_empty() && m2["remove"].as_array().unwrap().is_empty());
    r.raw(OUTBOX, &json!("[]"));
    let m3 = ask(&r, json!({ "q": "mirror", "mirrored": m2["entries"] }));
    assert_eq!(m3["remove"], json!(["contact-request|a"]));
    assert_eq!(m3["entries"], json!([]));
}
