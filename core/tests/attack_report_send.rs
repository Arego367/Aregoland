//! Attacks on sending a chat report (4457ae): what a crafted report must
//! never get past the rules.
//!
//! * The note's limit holds — spaces around it change nothing; past it
//!   nothing goes out.
//! * The media cap holds over all media together, and nothing goes out in part.
//! * One's own messages never carry a name or a device id, whatever is handed in.
//! * No house without an id, no name or good-faith tick without „Urheberrecht",
//!   no empty device id on the target.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn ask(m: &AppModel, op: &str, input: Value) -> Value {
    m.query(Card::App, json!({ "reports": { "q": "send", "op": op, "input": input.to_string() } })).unwrap()
}

fn post(m: &AppModel, over: Value) -> Value {
    let mut i = json!({ "target": { "kind": "message", "name": "N", "deviceId": "d" }, "reasons": ["spam"], "note": "n", "items": [], "locale": "de", "now": 1, "git": "", "edition": null });
    for (k, v) in over.as_object().unwrap() {
        i[k] = v.clone();
    }
    ask(m, "post", i)
}

#[test]
fn the_note_limit_holds() {
    let m = rig();
    let pad = " \u{a0}\u{3000}\n".repeat(50);
    assert_eq!(post(&m, json!({ "note": format!("{pad}{}{pad}", "x".repeat(4001)) }))["refuse"], json!("too-long"));
    assert!(post(&m, json!({ "note": format!("{pad}{}{pad}", "x".repeat(4000)) }))["refuse"].is_null());
    assert_eq!(ask(&m, "amend", json!({ "note": "y".repeat(4001) }))["refuse"], json!("too-long"));
}

#[test]
fn the_media_cap_holds_over_all_media() {
    let m = rig();
    let item = |size: f64| json!({ "mine": false, "name": "a", "deviceId": "d", "at": 1, "kind": "photo", "text": "", "reported": false, "mime": "image/png", "size": size, "blobType": "image/png" });
    let many: Vec<Value> = (0..9).map(|_| item(10.0 * 1024.0 * 1024.0)).collect();
    let r = post(&m, json!({ "items": many }));
    assert_eq!(r["refuse"], json!("too-large"));
    assert!(r.get("head").is_none() && r.get("entries").is_none(), "nothing goes out in part");
    let fits: Vec<Value> = (0..8).map(|_| item(10.0 * 1024.0 * 1024.0)).collect();
    assert_eq!(post(&m, json!({ "items": fits }))["entries"].as_array().unwrap().len(), 8);
}

#[test]
fn own_messages_carry_no_name_or_device() {
    let m = rig();
    let items: Value = serde_json::from_str(ask(&m, "items", json!({ "chosen": [
        { "msg": { "sender": "me", "type": "text", "text": "x", "at": 2 }, "senderName": "Somebody Else", "senderDeviceId": "dev-other" },
    ] })).as_str().unwrap()).unwrap();
    assert_eq!(items[0]["name"], json!(""));
    assert_eq!(items[0]["deviceId"], json!(null));
}

#[test]
fn the_body_carries_only_what_belongs() {
    let m = rig();
    let r = post(&m, json!({ "target": { "kind": "person", "name": "P", "deviceId": "" }, "page": { "part": null, "extraReasons": ["other"], "name": "Anna", "goodFaith": true, "house": { "space_id": "", "al_h_id": null } } }));
    let body: Value = serde_json::from_str(r["whole"].as_str().unwrap()).unwrap();
    for k in ["house", "name", "good_faith", "page", "proof"] {
        assert!(body.get(k).is_none(), "{k} went out");
    }
    assert!(body["target"].get("deviceId").is_none());
}
