//! Attacks on the PWv1 copy's key part (3835an, card 10). The copy a house
//! sends a member is meant for that one device:
//!
//! * the content key is bound to the recipient's device id — a copy opened
//!   under another id (a house member relabelling it, a second device of the
//!   account) gets another key;
//! * a header that is cut, carries foreign magic or no point is refused before
//!   any key is used;
//! * a recipient key that is no P-256 point is refused before anything is
//!   generated, and an own key without its secret is refused.

use std::sync::Arc;

use aregoland_core::crypto::P256Secret;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::Cloud, json!({ "crossOwner": q })).unwrap()
}

fn jwk(k: &P256Secret, with_d: bool) -> String {
    let (x, y) = k.public().jwk_xy();
    let mut j = json!({ "kty": "EC", "crv": "P-256", "x": x, "y": y });
    if with_d {
        j["d"] = json!(k.jwk_d().as_str());
    }
    j.to_string()
}

fn seal(m: &AppModel, recipient: &P256Secret, id: &str) -> (String, String) {
    let eph = P256Secret::generate().unwrap();
    let r = ask(m, json!({ "q": "seal", "recipientDeviceId": id, "recipient": jwk(recipient, false), "ephemeralD": eph.jwk_d().as_str(), "iv": "000102030405060708090a0b" }));
    (r["head"].as_str().unwrap().to_string(), r["key"].as_str().unwrap().to_string())
}

#[test]
fn the_key_is_bound_to_the_recipients_device_id() {
    let m = model();
    let me = P256Secret::generate().unwrap();
    let (head, key) = seal(&m, &me, "AC-DEV-A");
    let mine = ask(&m, json!({ "q": "open", "my": jwk(&me, true), "deviceId": "AC-DEV-A", "head": head, "len": 200 }));
    assert_eq!(mine["key"], key, "the recipient does not get the sender's key");
    let relabelled = ask(&m, json!({ "q": "open", "my": jwk(&me, true), "deviceId": "AC-DEV-B", "head": head, "len": 200 }));
    assert_ne!(relabelled["key"], key, "another device id gets the same key");
}

#[test]
fn a_broken_header_is_refused_before_any_key() {
    let m = model();
    let me = P256Secret::generate().unwrap();
    let (head, _) = seal(&m, &me, "AC-DEV-A");
    let try_open = |h: &str, len: usize| ask(&m, json!({ "q": "open", "my": jwk(&me, true), "deviceId": "AC-DEV-A", "head": h, "len": len }))["throws"].clone();
    assert_eq!(try_open(&head, 96), "cross_owner_crypto_blob_too_small");
    assert_eq!(try_open(&head[..100], 200), "cross_owner_crypto_blob_too_small", "a cut header");
    assert_eq!(try_open(&format!("50577632{}", &head[8..]), 200), "cross_owner_crypto_bad_magic");
    let no_point = format!("50577631{}{}", "04".to_string() + &"00".repeat(64), &head[138..]);
    assert!(try_open(&no_point, 200).as_str().unwrap().starts_with("DataError"), "a header without a point");
}

#[test]
fn bad_keys_are_refused() {
    let m = model();
    let me = P256Secret::generate().unwrap();
    let not_a_point = json!({ "kty": "EC", "crv": "P-256", "x": "A".repeat(43), "y": "A".repeat(43) }).to_string();
    assert!(ask(&m, json!({ "q": "recipientOk", "recipient": not_a_point })).as_str().unwrap().starts_with("DataError"));
    let (head, _) = seal(&m, &me, "AC-DEV-A");
    let no_d = ask(&m, json!({ "q": "open", "my": jwk(&me, false), "deviceId": "AC-DEV-A", "head": head, "len": 200 }));
    assert_eq!(no_d["throws"], "cross_owner_crypto_no_private_d");
}
