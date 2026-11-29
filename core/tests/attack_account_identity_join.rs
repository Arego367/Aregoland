//! Attacks on the account card's identity join (cover 4455 piece 5458).
//! What an attacker controls: the request and the grant another device sends
//! on the device sync, the own identities' entries another device sends (the
//! pot), and the shape of a question.
//!
//! * Off the main identity nothing is asked, granted, completed, sent or
//!   taken over (a separated profile must not learn the others).
//! * A hidden identity is never asked for, never granted, never sent, and an
//!   entry never lands on one.
//! * A request that names this device's own id, no device or no key is
//!   refused; the signed text binds both devices, the anchor, the root and
//!   the time.
//! * A grant for another identity or another device than the pending one, or
//!   under another anchor (or none), is refused; a recovery key that is no
//!   P-256 private key with its point is not taken.
//! * An entry that is not newer never replaces the record; an entry cannot
//!   set `hidden` or smuggle members past the cleaning.
//! * Unknown variants and members are refused.

use std::sync::Arc;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

const A: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const B: &str = "b2b2b2b2b2b2b2b2b2b2b2b2";

fn ask(q: &str, mut body: Value) -> Result<Value, CoreError> {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    body["q"] = json!(q);
    AppModel::new(cx).query(Card::Account, json!({ "identityJoin": body }))
}

fn get(q: &str, body: Value) -> Value {
    ask(q, body).unwrap()
}

fn text(v: &Value) -> Value {
    v.as_str().map_or(Value::Null, |s| Jv::parse(s).unwrap().to_value())
}

fn rec(id: &str, hidden: bool) -> Value {
    json!({ "id": id, "deviceIds": ["d1"], "alId": null, "nickname": id, "avatar": null, "createdAt": "", "hidden": hidden, "updatedAt": "2026-01-01T00:00:00.000Z", "leftAt": null })
}

fn keys() -> String {
    json!({ "identityId": "profile-P", "deviceId": A, "publicKeyJwk": { "kty": "EC" }, "privateKeyJwk": { "d": "a" }, "eudiHash": "eudi-1", "profileRoot": "root", "accountSecret": "s", "recoveryPrivateJwk": null }).to_string()
}

fn request(over: Value) -> String {
    let mut r = json!({ "kind": "request", "identityId": "profile-P", "deviceId": B, "publicKeyJwk": { "kty": "EC" } });
    for (k, v) in over.as_object().unwrap() {
        r[k] = v.clone();
    }
    r.to_string()
}

fn grant(over: Value) -> String {
    let mut g = json!({ "kind": "grant", "identityId": "profile-P", "deviceId": B, "eudiHash": "eudi-1", "profileRoot": "root", "timestamp": "t", "proof": { "signature": "s" }, "sealed": "x" });
    for (k, v) in over.as_object().unwrap() {
        g[k] = v.clone();
    }
    g.to_string()
}

fn pending() -> String {
    json!([{ "identityId": "profile-P", "deviceId": B, "publicKeyJwk": { "kty": "EC" }, "privateKeyJwk": { "d": "b" }, "askedAt": 0 }]).to_string()
}

#[test]
fn off_the_main_identity_nothing_moves() {
    let records = json!([rec("profile-P", false)]).to_string();
    assert!(get("ask", json!({ "main": false, "records": records, "pending": "[]", "carried": [false], "now": 1e12 })).is_null());
    let r = rec("profile-P", false).to_string();
    assert!(get("grant", json!({ "main": false, "record": r, "keys": keys(), "request": request(json!({})), "at": "t" })).is_null());
    assert!(get("complete", json!({ "main": false, "pending": pending(), "grant": grant(json!({})), "eudi": "eudi-1" })).is_null());
    assert_eq!(get("read", json!({ "main": false, "records": json!([rec("profile-P", false)]).to_string(), "bindings": "[]" })), json!("[]"));
    let item = json!({ "id": "profile-P", "nickname": "n", "updatedAt": "2027", "bindings": [] }).to_string();
    assert!(get("apply", json!({ "main": false, "item": item, "before": "null" })).is_null());
    assert_eq!(get("removed", json!({ "main": false, "id": "profile-P", "record": r })), json!(false));
}

#[test]
fn a_hidden_identity_never_travels() {
    let records = json!([rec("profile-H", true)]).to_string();
    let plan = get("ask", json!({ "main": true, "records": records, "pending": "[]", "carried": [false], "now": 1e12 }));
    assert_eq!(plan["steps"], json!([]));
    let h = rec("profile-H", true).to_string();
    assert!(get("grant", json!({ "main": true, "record": h, "keys": keys(), "request": request(json!({ "identityId": "profile-H" })), "at": "t" })).is_null());
    assert_eq!(get("read", json!({ "main": true, "records": records, "bindings": "[]" })), json!("[]"));
    let item = json!({ "id": "profile-H", "nickname": "n", "updatedAt": "2027", "bindings": [] }).to_string();
    assert!(get("apply", json!({ "main": true, "item": item, "before": h })).is_null());
}

#[test]
fn a_request_cannot_name_this_device_or_nothing() {
    let r = rec("profile-P", false).to_string();
    for over in [json!({ "deviceId": A }), json!({ "deviceId": "" }), json!({ "publicKeyJwk": null })] {
        assert!(get("grant", json!({ "main": true, "record": r, "keys": keys(), "request": request(over.clone()), "at": "t" })).is_null(), "{over}");
    }
    assert!(get("grant", json!({ "main": true, "record": "null", "keys": keys(), "request": request(json!({})), "at": "t" })).is_null());
    assert!(get("grant", json!({ "main": true, "record": r, "keys": "null", "request": request(json!({})), "at": "t" })).is_null());
    let ok = get("grant", json!({ "main": true, "record": r, "keys": keys(), "request": request(json!({})), "at": "T" }));
    assert_eq!(text(&ok["signs"]), json!(format!("{A}identity_link_profile{B}eudi-1rootT")));
}

#[test]
fn a_grant_must_answer_the_own_request_under_the_own_anchor() {
    let base = json!({ "main": true, "pending": pending(), "eudi": "eudi-1" });
    let with = |g: String, eudi: Value| {
        let mut b = base.clone();
        b["grant"] = json!(g);
        b["eudi"] = eudi;
        get("complete", b)
    };
    assert!(!with(grant(json!({})), json!("eudi-1")).is_null());
    assert!(with(grant(json!({ "identityId": "profile-Q" })), json!("eudi-1")).is_null());
    assert!(with(grant(json!({ "deviceId": A })), json!("eudi-1")).is_null());
    assert!(with(grant(json!({ "eudiHash": "eudi-other" })), json!("eudi-1")).is_null());
    assert!(with(grant(json!({ "eudiHash": "" })), json!("")).is_null());
    assert!(with(grant(json!({})), Value::Null).is_null());
}

#[test]
fn a_recovery_key_must_be_a_private_key() {
    let own = text(&json!(pending()))[0].to_string();
    for bad in [json!({ "x": "x", "y": "y" }).to_string(), "[\"d\",\"x\",\"y\"]".to_string(), "kaputt{".to_string(), "5".to_string()] {
        let done = get("joined", json!({ "own": own, "grant": grant(json!({})), "secret": "s", "recovery": bad, "record": "null", "alId": null }));
        let k = text(&done["keys"]);
        assert!(k["recoveryPrivateJwk"].is_null() && k["recoveryPublicJwk"].is_null(), "{bad}");
    }
}

#[test]
fn an_entry_never_goes_back_nor_hides() {
    let before = rec("profile-P", false).to_string();
    for stamp in ["2026-01-01T00:00:00.000Z", "2025-12-31T00:00:00.000Z"] {
        let item = json!({ "id": "profile-P", "nickname": "n", "updatedAt": stamp, "bindings": [] }).to_string();
        assert!(get("apply", json!({ "main": true, "item": item, "before": before })).is_null(), "{stamp}");
    }
    let item = json!({ "id": "profile-P", "nickname": "n", "updatedAt": "2027", "bindings": [], "hidden": true, "deviceIds": ["evil"], "extra": 1, "fields": { "status": " s ", "x": 1 } }).to_string();
    let r = text(&get("apply", json!({ "main": true, "item": item, "before": before }))["record"]);
    assert_eq!(r["hidden"], json!(false));
    assert_eq!(r["deviceIds"], json!(["d1"]));
    assert!(r.get("extra").is_none());
    assert_eq!(r["fields"], json!({ "status": "s" }));
    for bad in [json!(null), json!("profile-P"), json!({ "id": "", "nickname": "n", "updatedAt": "u", "bindings": [] }), json!({ "id": "p", "nickname": 5, "updatedAt": "u", "bindings": [] }), json!({ "id": "p", "nickname": "n", "updatedAt": "u", "bindings": {} })] {
        assert!(get("apply", json!({ "main": true, "item": bad.to_string(), "before": "null" })).is_null(), "{bad}");
    }
}

#[test]
fn the_events_are_told_apart_by_shape() {
    assert_eq!(get("kind", json!({ "payload": request(json!({})) })), json!("request"));
    assert_eq!(get("kind", json!({ "payload": grant(json!({})) })), json!("grant"));
    for bad in [request(json!({ "publicKeyJwk": "k" })), request(json!({ "deviceId": 5 })), grant(json!({ "proof": { "signature": 1 } })), grant(json!({ "sealed": null })), "null".to_string(), "\"request\"".to_string()] {
        assert!(get("kind", json!({ "payload": bad })).is_null(), "{bad}");
    }
}

#[test]
fn unknown_questions_and_members_are_refused() {
    assert!(ask("nope", json!({})).is_err());
    assert!(ask("kind", json!({ "payload": "null", "extra": 1 })).is_err());
    assert!(ask("pending", json!({})).is_err());
}
