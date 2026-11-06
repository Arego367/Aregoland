//! Attacks on the house's images and the group image (4015g,
//! `core/src/cards/house/house_images.rs`). Every member sends house syncs, so
//! a ref is sender-controlled: it must never make a receiver fetch another
//! house's object, an object of any other shape or an unbounded one, never
//! make it delete anything it did not upload itself, and a forged or replayed
//! ref of a superseded state must never overwrite a newer one. A group image
//! from the wire must never be a URL a member's device would fetch.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn op(m: &AppModel, name: &str, args: Value) -> Result<Value, CoreError> {
    let mut q: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
    q.insert("q".into(), json!(name));
    q.insert("clock".into(), json!("1792584000000"));
    q.insert("answers".into(), json!({}));
    let out = m.query(Card::House, json!({ "roles": q }))?;
    Ok(match out.as_str() {
        Some(t) => serde_json::from_str(t).unwrap(),
        None => Value::Null,
    })
}

const S: &str = "space-a";
const UUID: &str = "0a1b2c3d-0000-4000-8000-00000000000f";

fn good(over: Value) -> Value {
    let mut r = json!({ "storageKey": format!("space-images/{S}/{UUID}"), "provider": "custom-s3", "keyB64": "k".repeat(44), "ivB64": "i".repeat(16), "size": 300, "mime": "image/png" });
    for (k, v) in over.as_object().unwrap() {
        r[k] = v.clone();
    }
    r
}

#[test]
fn a_forged_ref_never_reaches_beyond_its_house() {
    let m = model();
    let max = 1_048_576;
    for key in [
        format!("space-images/space-b/{UUID}"),
        format!("space-images/{S}/../{UUID}"),
        format!("space-images/{S}/{UUID}/more"),
        format!("space-images//{UUID}"),
        format!("chat-files/{S}/{UUID}"),
        format!("space-images/{S}/{}", UUID.to_uppercase()),
        format!("space-images/{S}/{UUID}\n"),
        format!(" space-images/{S}/{UUID}"),
        format!("space-images/{S}/{}", "a".repeat(600)),
    ] {
        let out = op(&m, "imgSanitize", json!({ "raw": good(json!({ "storageKey": key })), "maxBytes": max, "spaceId": S })).unwrap();
        assert_eq!(out, Value::Null, "{key:?}");
    }
    // No house named: nothing belongs.
    assert_eq!(op(&m, "imgSanitize", json!({ "raw": good(json!({})), "maxBytes": max, "spaceId": "" })).unwrap(), Value::Null);
    // A folder id that is no id is dropped, the ref stays.
    let out = op(&m, "imgSanitize", json!({ "raw": good(json!({ "folderId": "../other" })), "maxBytes": max, "spaceId": S })).unwrap();
    assert!(out.get("folderId").is_none() && out["storageKey"].is_string());
}

#[test]
fn a_declared_size_is_bounded_and_so_are_the_bytes_that_come() {
    let m = model();
    for size in [json!(0), json!(-1), json!(1_048_577), json!(1e300), json!("300"), json!(null)] {
        let out = op(&m, "imgSanitize", json!({ "raw": good(json!({ "size": size })), "maxBytes": 1_048_576, "spaceId": S })).unwrap();
        assert_eq!(out, Value::Null, "{size}");
    }
    // A ref may declare a small size over a large object: the bytes are checked again.
    assert_eq!(op(&m, "imgTooBig", json!({ "size": 1_048_577, "kind": "icon" })).unwrap(), json!(true));
    assert_eq!(op(&m, "imgTooBig", json!({ "size": 16 * 1_048_576 + 1, "kind": "emoji" })).unwrap(), json!(true));
    assert_eq!(op(&m, "imgTooBig", json!({ "size": 16 * 1_048_576, "kind": "emoji" })).unwrap(), json!(false));
    // Over-long key material is no ref.
    for (k, v) in [("keyB64", "k".repeat(65)), ("ivB64", "i".repeat(33))] {
        assert_eq!(op(&m, "imgSanitize", json!({ "raw": good(json!({ k: v })), "maxBytes": 1_048_576, "spaceId": S })).unwrap(), Value::Null, "{k}");
    }
}

#[test]
fn only_an_own_upload_is_ever_deleted() {
    let m = model();
    let theirs = good(json!({}));
    let raw = json!({ S: { "icon": theirs, "ownKeys": [format!("space-images/{S}/1a1b2c3d-0000-4000-8000-00000000000f")] } }).to_string();
    assert_eq!(op(&m, "imgDeletePlan", json!({ "raw": raw, "spaceId": S, "ref": theirs })).unwrap(), json!("skip"));
    // The same key held as own by ANOTHER house's entry does not count here.
    let raw = json!({ "space-b": { "ownKeys": [theirs["storageKey"]] } }).to_string();
    assert_eq!(op(&m, "imgDeletePlan", json!({ "raw": raw, "spaceId": S, "ref": theirs })).unwrap(), json!("skip"));
    // Own, but in the former platform bucket: nothing to ask anyone to delete.
    let mut old = theirs.clone();
    old.as_object_mut().unwrap().remove("provider");
    let raw = json!({ S: { "ownKeys": [theirs["storageKey"]] } }).to_string();
    assert_eq!(op(&m, "imgDeletePlan", json!({ "raw": raw, "spaceId": S, "ref": old })).unwrap(), json!("forget"));
    assert_eq!(op(&m, "imgDeletePlan", json!({ "raw": raw, "spaceId": S, "ref": theirs })).unwrap(), json!("delete"));
    // The own list is bounded: 1 000 uploads keep 20.
    let mut text = Value::Null;
    for i in 0..1000 {
        text = op(&m, "imgOwnRemember", json!({ "raw": text, "spaceId": S, "storageKey": format!("k{i}") })).unwrap();
    }
    let all: Value = serde_json::from_str(text.as_str().unwrap()).unwrap();
    assert_eq!(all[S]["ownKeys"].as_array().unwrap().len(), 20);
    assert_eq!(all[S]["ownKeys"][19], json!("k999"));
}

#[test]
fn a_replayed_or_superseded_state_never_overwrites_a_newer_one() {
    let m = model();
    let newer = good(json!({ "storageKey": format!("space-images/{S}/2a1b2c3d-0000-4000-8000-00000000000f") }));
    let raw = json!({ S: { "icon": newer } }).to_string();
    // The bytes of the older state came in late: nothing is taken or marked.
    let late = format!("space-images/{S}/{UUID}");
    let out = op(&m, "imgTake", json!({ "raw": raw, "spaceId": S, "kind": "icon", "storageKey": late, "mime": "image/png", "dataUrlLength": 100 })).unwrap();
    assert_eq!(out, json!({ "result": "superseded" }));
    assert_eq!(op(&m, "imgMarkFailed", json!({ "raw": raw, "spaceId": S, "kind": "icon", "storageKey": late })).unwrap(), Value::Null);
    // The same storage key again changes nothing, whatever else the sync claims.
    let raw = json!({ S: { "icon": good(json!({})), "iconLoadedKey": late } }).to_string();
    let out = op(&m, "imgApplyIncoming", json!({ "raw": raw, "spaceId": S, "incoming": { "icon": good(json!({ "size": 999, "mime": "text/html" })) } })).unwrap();
    assert_eq!(out, json!({ "changed": false }));
    // Content that is no image, or one past the appearance bound, is rejected for good.
    let raw = json!({ S: { "icon": good(json!({})) } }).to_string();
    let out = op(&m, "imgTake", json!({ "raw": raw, "spaceId": S, "kind": "icon", "storageKey": late, "mime": "text/html", "dataUrlLength": 10 })).unwrap();
    assert_eq!(out["result"], json!("rejected"));
    let out = op(&m, "imgTake", json!({ "raw": raw, "spaceId": S, "kind": "icon", "storageKey": late, "mime": "image/png", "dataUrlLength": 512 * 1024 + 1 })).unwrap();
    assert_eq!(out["result"], json!("rejected"));
    // A failed state is not due again until the ref changes.
    let raw = json!({ S: { "icon": good(json!({})), "iconFailedKey": late } }).to_string();
    assert_eq!(op(&m, "imgDue", json!({ "raw": raw, "spaceId": S, "kind": "icon" })).unwrap(), Value::Null);
}

#[test]
fn an_odd_store_is_read_as_javascript_reads_it() {
    let m = model();
    for junk in ["{nope", "", "[1,2]", "5"] {
        assert_eq!(op(&m, "imgRefsLoad", json!({ "raw": junk, "spaceId": S })).unwrap(), json!({}), "{junk:?}");
    }
    assert!(op(&m, "imgRefsLoad", json!({ "raw": "null", "spaceId": S })).is_err());
    // A house named `__proto__` never reaches the prototype.
    let text = op(&m, "imgRefsSave", json!({ "raw": "{}", "spaceId": "__proto__", "entry": { "icon": 1 } })).unwrap();
    assert_eq!(text, json!("{}"));
}

#[test]
fn the_group_image_is_never_a_url_and_the_name_never_empty() {
    let m = model();
    for raw in [
        json!("https://tracker.example/pixel.png"),
        json!("data:image/svg+xml;base64,PHN2Zz4="),
        json!("data:text/html;base64,PGgxPg=="),
        json!("data:image/png;base64,AAAA\nhttps://x"),
        json!(format!("data:image/png;base64,{}", "A".repeat(120_000))),
        json!(5),
        json!(null),
    ] {
        assert_eq!(op(&m, "groupAvatarAccept", json!({ "raw": raw })).unwrap(), Value::Null, "{raw}");
    }
    assert_eq!(op(&m, "groupAvatarAccept", json!({ "raw": "" })).unwrap(), json!(""));
    for raw in [json!(""), json!(" \u{a0}\u{feff} "), json!("x".repeat(201)), json!(["Familie"])] {
        assert_eq!(op(&m, "groupNameAccept", json!({ "raw": raw })).unwrap(), Value::Null, "{raw}");
    }
    assert_eq!(op(&m, "groupNameAccept", json!({ "raw": "  Familie  " })).unwrap(), json!("Familie"));
}
