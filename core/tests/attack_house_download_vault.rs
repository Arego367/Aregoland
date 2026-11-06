//! Attacks on the bound vault and on opening a bound entry (4015f,
//! `core/src/cards/house/download_vault.rs`, `download_open.rs`). The vault
//! lies on a device that two profiles may share; its rows and the "lay here"
//! list in `localStorage` can be rewritten by anyone with the device in hand.
//! Another profile's row must never be taken, overwritten or dropped; an
//! unfinished or an older version never counts as lying here; a forged list
//! never makes "cleared" out of "never here" for another profile and never
//! grows without bound; and opening never hands out a content the app cannot
//! show itself (SVG as an image, PDF to the system) nor promises a size the
//! device cannot carry.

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
    q.insert("clock".into(), json!("1792929600000"));
    q.insert("answers".into(), json!({}));
    let out = m.query(Card::House, json!({ "roles": q }))?;
    Ok(match out.as_str() {
        Some(t) => serde_json::from_str(t).unwrap(),
        None => Value::Null,
    })
}

fn head(owner: &str) -> Value {
    json!({ "key": "s/e", "spaceId": "s", "entryId": "e", "ownerDeviceId": owner, "keyId": "k1", "contentHash": "h1", "fileName": "f", "mimeType": "video/mp4", "sizeBytes": 20, "storedAt": "2026-10-21T12:00:00.000Z" })
}

#[test]
fn another_profiles_row_is_never_mine() {
    let m = model();
    let theirs = head("B");
    assert_eq!(op(&m, "vaultForeign", json!({ "row": theirs, "owner": "A" })).unwrap(), json!(true));
    assert_eq!(op(&m, "vaultOwned", json!({ "row": theirs, "owner": "A" })).unwrap(), json!(false));
    // An owner of another type, or none, is no match — never "mine".
    for forged in [json!(1), json!(null), json!(["A"]), json!({ "A": true })] {
        let mut row = head("A");
        row["ownerDeviceId"] = forged.clone();
        assert_eq!(op(&m, "vaultOwned", json!({ "row": row, "owner": "A" })).unwrap(), json!(false), "{forged}");
        assert_eq!(op(&m, "vaultReadable", json!({ "entry": row, "owner": "A" })).unwrap(), json!(false), "{forged}");
    }
    // Nobody at the device reads nothing — not even a row that names nobody.
    let mut nobody = head("A");
    nobody.as_object_mut().unwrap().remove("ownerDeviceId");
    assert_eq!(op(&m, "vaultReadable", json!({ "entry": nobody, "owner": null })).unwrap(), json!(false));
    // Going on over another profile's head is refused, finishing or marking it does nothing.
    let same = json!({ "keyId": "k1", "contentHash": "h1", "chunkBytes": null, "chunkCount": null });
    assert_eq!(op(&m, "vaultBegin", json!({ "head": theirs, "owner": "A", "args": same })).unwrap(), json!("foreign"));
    assert_eq!(op(&m, "vaultFinish", json!({ "head": theirs, "owner": "A" })).unwrap(), Value::Null);
    assert_eq!(op(&m, "vaultMarkPending", json!({ "head": theirs, "owner": "A" })).unwrap(), Value::Null);
    // A row the writer puts names the device that writes, never one from the arguments.
    let row = op(&m, "vaultRow", json!({ "kind": "whole", "owner": "A", "args": { "spaceId": "s", "entryId": "e", "ownerDeviceId": "B", "key": "x/y", "keyId": "k1" } })).unwrap();
    assert_eq!(row["ownerDeviceId"], json!("A"));
    assert_eq!(row["key"], json!("s/e"));
}

#[test]
fn an_unfinished_or_older_version_never_counts() {
    let m = model();
    let mut unfinished = head("A");
    unfinished["pending"] = json!(true);
    assert_eq!(op(&m, "vaultReadable", json!({ "entry": unfinished, "owner": "A" })).unwrap(), json!(false));
    // The record names a new key generation (the file was replaced): the old ciphertext is no hit.
    assert_eq!(op(&m, "vaultReadable", json!({ "entry": head("A"), "owner": "A", "expect": { "keyId": "k2" } })).unwrap(), json!(false));
    assert_eq!(op(&m, "vaultReadable", json!({ "entry": head("A"), "owner": "A", "expect": { "contentHash": "h2" } })).unwrap(), json!(false));
    // A replayed head of an older version does not make the begin "go on".
    let newer = json!({ "keyId": "k2", "contentHash": "h1", "chunkBytes": 8, "chunkCount": 3 });
    let mut old = head("A");
    old["chunkBytes"] = json!(8);
    old["chunkCount"] = json!(3);
    assert_eq!(op(&m, "vaultBegin", json!({ "head": old, "owner": "A", "args": newer })).unwrap(), json!("fresh"));
    // `"3"` is no 3: a forged count never matches.
    let forged = json!({ "keyId": "k1", "contentHash": "h1", "chunkBytes": 8, "chunkCount": "3" });
    assert_eq!(op(&m, "vaultBegin", json!({ "head": old, "owner": "A", "args": forged })).unwrap(), json!("fresh"));
    // Unfinished and pieces are no entries in the list.
    let mut piece = head("A");
    piece["part"] = json!(0);
    let listed = op(&m, "vaultListed", json!({ "rows": [unfinished, piece, head("A")] })).unwrap();
    assert_eq!(listed.as_array().unwrap().len(), 1);
    // A piece of another entry or a part that is no number is no piece.
    assert_eq!(op(&m, "vaultChunkPart", json!({ "row": { "entryId": "x", "part": 1 }, "entryId": "e" })).unwrap(), Value::Null);
    assert_eq!(op(&m, "vaultChunkPart", json!({ "row": { "entryId": "e", "part": "1" }, "entryId": "e" })).unwrap(), Value::Null);
}

#[test]
fn a_forged_kept_list_stays_bounded_and_per_profile() {
    let m = model();
    // B's mark never says A's entry was cleared.
    let raw = json!([{ "owner": "B", "key": "s/e" }]).to_string();
    assert_eq!(op(&m, "vaultKeptHas", json!({ "raw": raw, "owner": "A", "key": "s/e" })).unwrap(), json!(false));
    // Forgetting A's never forgets B's, and a house prefix never reaches a longer house name.
    let raw = json!([{ "owner": "A", "key": "s/e" }, { "owner": "B", "key": "s/e" }, { "owner": "A", "key": "sx/e" }]).to_string();
    let out = op(&m, "vaultKeptForget", json!({ "raw": raw, "owner": "A", "match": { "spaceId": "s" } })).unwrap();
    let rows: Value = serde_json::from_str(out.as_str().unwrap()).unwrap();
    assert_eq!(rows, json!([{ "owner": "B", "key": "s/e" }, { "owner": "A", "key": "sx/e" }]));
    // 100 000 forged rows: the next write keeps 500.
    let many: Vec<Value> = (0..100_000).map(|i| json!({ "owner": "A", "key": format!("s/{i}") })).collect();
    let out = op(&m, "vaultKeptRemember", json!({ "raw": Value::Array(many).to_string(), "owner": "A", "key": "s/new" })).unwrap();
    let rows: Value = serde_json::from_str(out.as_str().unwrap()).unwrap();
    assert_eq!(rows.as_array().unwrap().len(), 500);
    assert_eq!(rows[499], json!({ "owner": "A", "key": "s/new" }));
    // Text that is no list is no list — never an error that stops opening.
    for junk in ["{", "\"x\"", "{\"owner\":\"A\",\"key\":\"s/e\"}", "[[[[[[[[[[]]]]]]]]]]", ""] {
        assert_eq!(op(&m, "vaultKeptHas", json!({ "raw": junk, "owner": "A", "key": "s/e" })).unwrap(), json!(false), "{junk}");
    }
    // Nobody at the device remembers nothing.
    assert_eq!(op(&m, "vaultKeptRemember", json!({ "raw": "[]", "owner": null, "key": "s/e" })).unwrap(), Value::Null);
}

#[test]
fn the_ids_of_a_house_are_its_own() {
    let m = model();
    let keys = json!(["s/e1", "s/e1#0", "s/e1#1", "sx/e2", "s/e3#5", "t/s/e4", "s/", "s/#9"]);
    assert_eq!(op(&m, "vaultEntryIds", json!({ "keys": keys, "spaceId": "s" })).unwrap(), json!(["e1", "e3"]));
}

#[test]
fn opening_never_hands_a_content_out_of_the_app() {
    let m = model();
    for svg in ["image/svg+xml", "IMAGE/SVG+XML", " image/svg+xml ; charset=utf-8", "image/svg+xml;"] {
        assert_eq!(op(&m, "viewerShapeFor", json!({ "mimeType": svg })).unwrap(), json!("text"), "{svg}");
    }
    for out in ["application/pdf", "application/octet-stream", "application/x-msdownload", "", "image", "\u{0}image/png"] {
        assert_eq!(op(&m, "viewerShapeFor", json!({ "mimeType": out })).unwrap(), json!("none"), "{out:?}");
    }
    // A mime type of a megabyte is read, not walked forever.
    let long = format!("video/{}", "x".repeat(1 << 20));
    assert_eq!(op(&m, "viewerShapeFor", json!({ "mimeType": long })).unwrap(), json!("video"));
    // A mime type that is no text is the web's TypeError, never a shape.
    assert!(op(&m, "viewerShapeFor", json!({ "mimeType": 5 })).is_err());
}

#[test]
fn the_gate_and_the_way_hold() {
    let m = model();
    assert_eq!(op(&m, "openGate", json!({ "access": "open", "locked": false })).unwrap(), json!("not_bound"));
    assert_eq!(op(&m, "openGate", json!({ "access": "BOUND", "locked": false })).unwrap(), json!("not_bound"));
    assert_eq!(op(&m, "openGate", json!({ "access": "bound", "locked": true })).unwrap(), json!("locked"));
    assert_eq!(op(&m, "openGate", json!({ "access": "bound", "locked": false })).unwrap(), Value::Null);
    // No key: no stream either.
    assert_eq!(op(&m, "openRoute", json!({ "hasKey": false, "planned": true, "streaming": true })).unwrap(), json!("no_entitlement"));
    assert_eq!(op(&m, "openRoute", json!({ "hasKey": true, "planned": false, "streaming": true })).unwrap(), json!("blob"));
    assert_eq!(op(&m, "openRoute", json!({ "hasKey": true, "planned": true, "streaming": true })).unwrap(), json!("stream"));
}

#[test]
fn the_blob_way_promises_nothing_the_device_cannot_carry() {
    let m = model();
    let wall = 2.0 * 1024.0 * 1024.0 * 1024.0;
    for memory in [json!(1e300), json!(-1), json!(0), json!("64"), json!(null), json!(0.0001)] {
        let limit = op(&m, "blobViewLimitBytes", json!({ "deviceMemory": memory })).unwrap().as_f64().unwrap();
        assert!((0.0..=wall).contains(&limit), "{memory}: {limit}");
    }
    let fits = op(&m, "openBlobFits", json!({ "sizeBytes": wall + 1.0, "deviceMemory": 64 })).unwrap();
    assert_eq!(fits, json!({ "limitBytes": 2147483648u64, "tooLarge": true }));
    // A size the record states as text is still compared as JavaScript does.
    let fits = op(&m, "openBlobFits", json!({ "sizeBytes": "3000000000", "deviceMemory": 64 })).unwrap();
    assert_eq!(fits["tooLarge"], json!(true));
}

#[test]
fn cleared_is_said_only_when_it_lay_here() {
    let m = model();
    let r = op(&m, "openReader", json!({ "chunkCount": 3, "have": 0, "keptBefore": false })).unwrap();
    assert_eq!(r, json!({ "hadEverything": false, "wasEvicted": false, "markPending": true }));
    let r = op(&m, "openReader", json!({ "chunkCount": 3, "have": 0, "keptBefore": true })).unwrap();
    assert_eq!(r["wasEvicted"], json!(true));
    // One piece left: not cleared, but not everything either.
    let r = op(&m, "openReader", json!({ "chunkCount": 3, "have": 1, "keptBefore": true })).unwrap();
    assert_eq!(r, json!({ "hadEverything": false, "wasEvicted": false, "markPending": true }));
    // The whole hash once, and only with every piece here.
    assert_eq!(op(&m, "openVerifyDue", json!({ "autoVerify": true, "verifying": false, "alreadyVerified": false, "have": 2, "chunkCount": 3 })).unwrap(), json!(false));
    assert_eq!(op(&m, "openVerifyDue", json!({ "autoVerify": true, "verifying": false, "alreadyVerified": true, "have": 3, "chunkCount": 3 })).unwrap(), json!(false));
    assert_eq!(op(&m, "openVerifyDue", json!({ "autoVerify": true, "verifying": false, "alreadyVerified": false, "have": 3, "chunkCount": 3 })).unwrap(), json!(true));
    // A store that is not full never claims a bound.
    let issue = op(&m, "openStoreIssue", json!({ "spaceId": "s", "entryId": "e", "full": false, "reason": "limit", "capacityBytes": 5 })).unwrap();
    assert_eq!(issue, json!({ "spaceId": "s", "entryId": "e", "reason": "error" }));
}
