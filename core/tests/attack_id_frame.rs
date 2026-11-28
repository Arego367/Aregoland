//! Attacks on the live line's id frame (4931h, `core/src/cards/app/id_frame.rs`).
//! A key that does not prove its id changes nothing (forged); a proven id
//! that is not the pair room's peer never reaches the contact store, its
//! key, capabilities, bundle and key packages are not taken (foreign: contact
//! M renaming contact Z); a withheld name stands as none and drops the cached
//! one; the name never travels over the unproven ECDH layer, and to a peer
//! the rules hide it from only with the question asked; a lookup that throws
//! hides the name (fails closed); relayed introductions without a key stay
//! bounded; the Olm reintroduction waits its minute.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "idframe": { "q": q, "a": a.to_string() } })).unwrap()
}

fn intro(cert: bool, device: &str, peer: Value) -> Value {
    json!({ "deviceId": device, "hasKey": true, "hasName": true, "nameWithheld": false, "peer": peer, "hasBundle": true, "hasStore": true, "keyPackages": 2, "f": { "selfCert": cert } })
}

#[test]
fn an_unproven_key_changes_nothing() {
    let m = core();
    let t = ask(&m, "take", intro(false, "Z", json!("Z")));
    assert_eq!((t["contact"].clone(), t["learnKey"].clone(), t["caps"].clone()), (json!(false), json!(false), json!(false)));
    assert_eq!(ask(&m, "take", json!({ "deviceId": "Z", "hasKey": true, "f": {} })), json!({ "need": ["selfCert"] }), "the proof is asked first");
}

#[test]
fn another_id_never_renames_the_peer() {
    let m = core();
    let t = ask(&m, "take", intro(true, "Z", json!("M")));
    assert_eq!(t["contact"], json!(false));
    assert_eq!(t["learnKey"], json!(false));
    assert_eq!(t["bundle"], json!(false));
    assert_eq!(t["keyPackages"], json!(false));
    let group = ask(&m, "take", intro(true, "Z", Value::Null));
    assert_eq!(group["contact"], json!(false), "a room without a peer names no contact");
    assert_eq!(group["learnKey"], json!(true), "but the proven key is learned");
}

#[test]
fn a_withheld_name_stands_as_none() {
    let m = core();
    let t = ask(&m, "take", json!({ "deviceId": "Z", "hasKey": true, "hasName": false, "nameWithheld": true, "peer": "Z", "f": { "selfCert": true } }));
    assert_eq!((t["contact"].clone(), t["noName"].clone(), t["dropName"].clone()), (json!(true), json!(true), json!(true)));
}

#[test]
fn the_name_never_travels_unproven() {
    let m = core();
    let ecdh = ask(&m, "send", json!({ "channelOpen": true, "wsOpen": true, "hasKey": true, "hasSession": false, "hasPayload": true, "via": null, "own": false }));
    assert_eq!((ecdh["overSignal"].clone(), ecdh["askName"].clone(), ecdh["owed"].clone()), (json!(false), json!(false), json!(true)));
    let wedge = ask(&m, "send", json!({ "channelOpen": false, "wsOpen": true, "hasKey": true, "hasSession": true, "hasPayload": true, "via": "ecdh", "own": false }));
    assert_eq!((wedge["seal"].clone(), wedge["overSignal"].clone(), wedge["owed"].clone()), (json!("ecdh"), json!(false), Value::Null));
    assert_eq!(ask(&m, "nameVisible", json!({ "f": { "peer": "Z", "threw": true } })), json!({ "v": false }), "fails closed");
    assert_eq!(ask(&m, "nameVisible", json!({ "f": { "peer": "Z", "ownDevice": false, "contactPersonal": false } })), json!({ "v": false }));
}

#[test]
fn holds_and_throttles_stay_bounded() {
    let m = core();
    assert_eq!(ask(&m, "relayHold", json!({ "held": 4 })), json!("drop"));
    // 5399: a peer that floods candidates before the answer holds at most 64 on this device.
    assert_eq!(ask(&m, "iceHold", json!({ "held": 0 })), json!(0));
    assert_eq!(ask(&m, "iceHold", json!({ "held": 63 })), json!(0));
    assert_eq!(ask(&m, "iceHold", json!({ "held": 64 })), json!(1));
    assert_eq!(ask(&m, "iceHold", json!({ "held": 100 })), json!(37), "an over-full queue shrinks back to the cap");
    assert_eq!(ask(&m, "iceHold", json!({ "held": "many" })), json!(0));
    assert_eq!(ask(&m, "iceHold", json!({ "held": -5 })), json!(0));
    let mut held = 0u64;
    for _ in 0..10_000 {
        held = held - ask(&m, "iceHold", json!({ "held": held })).as_u64().unwrap() + 1;
    }
    assert_eq!(held, 64, "ten thousand candidates leave 64 held");
    assert_eq!(ask(&m, "reintro", json!({ "olmLine": true, "hasKey": true, "at": 1000, "now": 60_999 })), json!(false));
    assert_eq!(ask(&m, "restart", json!({ "at": 1000, "now": 61_000 })), json!(true));
}
