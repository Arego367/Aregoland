//! Attacks on the house downloads' and the small cloud files' rules (5201i):
//! a replacement drawn onto the old key, a bent access, a superseded record
//! from another house, a hash that differs only in case, a bent grant
//! version, a cached copy that keeps failing and a wrong whole-file hash.
//! None may overwrite the published bytes, open a bound entry without its
//! key, delete another house's objects or keep a wrong file on the device.

mod people_rig;

use aregoland_core::viewmodel::{AppModel, Card};
use people_rig::*;
use serde_json::{json, Map, Value};

fn roles(m: &AppModel, op: &str, args: Value) -> Value {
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
fn the_published_bytes_are_never_overwritten() {
    let r = rig();
    let base = roles(&r.m, "downloadStorageKey", json!({ "spaceId": "sp", "entryId": "e" }));
    let old = format!("{}.rabc", base.as_str().unwrap());
    assert_eq!(roles(&r.m, "downloadReplacementKey", json!({ "spaceId": "sp", "entryId": "e", "previousKey": old, "draw": "abc" })), Value::Null);
    // A draw that only looks like the old one is another key.
    let k = roles(&r.m, "downloadReplacementKey", json!({ "spaceId": "sp", "entryId": "e", "previousKey": old, "draw": "ABC" }));
    assert!(k.is_string() && k != json!(old));
    // A rollback names only the fresh key's pieces, as many as were written.
    let keys = roles(&r.m, "downloadRollbackKeys", json!({ "baseKey": "fresh", "written": 2 }));
    assert_eq!(keys, json!(["fresh.c0", "fresh.c1"]));
    for w in [json!(-3), json!(null), json!("x")] {
        assert_eq!(roles(&r.m, "downloadRollbackKeys", json!({ "baseKey": "fresh", "written": w.clone() })), json!([]), "{w}");
    }
}

#[test]
fn a_bound_entry_never_opens_without_its_key() {
    let r = rig();
    let plan = |acc: Value, key: Value| roles(&r.m, "downloadDecryptPlan", json!({ "access": acc, "hasKey": key }));
    assert_eq!(plan(json!("bound"), json!(false)), json!("space_download_no_entry_key"));
    assert_eq!(plan(json!("bound"), json!("")), json!("space_download_no_entry_key"));
    // Only exactly `bound` is bound — a bent label reads as open (its bytes are what they are, and the hash still checks).
    assert_eq!(plan(json!("Bound"), json!(false)), json!("plain"));
    // A bound entry's key: never a fresh one when one is stored (that would void every entitlement).
    assert_eq!(roles(&r.m, "downloadEntryKeyPick", json!({ "access": "bound", "given": false, "stored": true })), json!("stored"));
    assert_eq!(roles(&r.m, "downloadEntryKeyPick", json!({ "access": "BOUND", "given": true, "stored": true })), Value::Null);
    // The hash compares exactly.
    let h = "ab".repeat(32);
    assert_eq!(roles(&r.m, "downloadHashOk", json!({ "hash": h, "contentHash": h.to_uppercase() })), json!(false));
    assert_eq!(roles(&r.m, "downloadHashOk", json!({ "hash": null, "contentHash": null })), json!(true), "as the web compared: both missing");
}

#[test]
fn no_other_house_loses_its_objects() {
    let r = rig();
    let plan = |prev: Value, cur: Value| roles(&r.m, "downloadSuperseded", json!({ "previous": prev, "current": cur }));
    let cur = json!({ "spaceId": "sp-a", "storageKey": "k-new" });
    assert_eq!(plan(json!({ "spaceId": "sp-b", "storageKey": "k-old" }), cur.clone())["drop"], json!(false));
    assert_eq!(plan(json!({ "spaceId": "sp-a", "storageKey": "k-new" }), cur.clone())["drop"], json!(false), "the same key is the current bytes");
    assert_eq!(plan(json!({ "spaceId": "sp-a", "storageKey": "k-old" }), Value::Null), json!({ "drop": false, "keep": [] }), "not saved: all stays");
    assert_eq!(plan(json!({ "spaceId": "sp-a", "storageKey": "k-old" }), cur)["keep"], json!(["k-new"]));
}

#[test]
fn a_wrong_file_does_not_stay_on_the_device() {
    let r = rig();
    let whole = |h: &str, gather: bool| roles(&r.m, "openWhole", json!({ "hash": h, "contentHash": "a".repeat(64), "gather": gather }));
    assert_eq!(whole(&"b".repeat(64), false), json!({ "finish": false, "drop": true, "error": null }));
    assert_eq!(whole(&"b".repeat(64), true)["error"], json!("space_download_hash_mismatch"));
    assert_eq!(whole(&"A".repeat(64), true)["drop"], json!(true), "case counts");
    assert_eq!(whole(&"a".repeat(64), true), json!({ "finish": true, "drop": false, "error": null }));
    // A broken cached copy is dropped and fetched again — never opened again from the device.
    assert_eq!(roles(&r.m, "openCachedFailed", json!({})), json!({ "drop": true, "fetch": true }));
    // Wrong bytes drop what lies here; an abort keeps it.
    assert_eq!(roles(&r.m, "openGatherFailed", json!({ "unreachable": false })), json!(true));
    assert_eq!(roles(&r.m, "openGatherFailed", json!({ "unreachable": true })), json!(false));
}

#[test]
fn a_bent_grant_version_is_refused_before_the_founder() {
    let r = rig();
    let shape = |g: Value| r.m.query(Card::Cloud, json!({ "houseProofs": { "q": "grantShape", "grant": g.to_string() } })).unwrap();
    for g in [json!({ "v": "1" }), json!({ "v": 1.5 }), json!({}), json!([1]), json!("v1"), json!({ "v": true })] {
        assert_eq!(shape(g.clone()), json!(false), "{g}");
    }
    assert_eq!(shape(json!({ "v": 1.0 })), json!(true));
    let sc = |k: &str| r.m.query(Card::Cloud, json!({ "houseProofs": { "q": "selfCreated", "kind": k } })).unwrap();
    assert_eq!((sc("File"), sc("file "), sc("")), (json!(false), json!(false), json!(false)));
}
