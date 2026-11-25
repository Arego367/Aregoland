//! House downloads and the small cloud files (5201i, cards 6 and 10) against
//! the web app's vectors (house-downloads-small.json; writer
//! `scripts/native-shared/vectors/house-downloads-small.ts`, written before
//! `space-downloads.ts`, `space-download-chunks.ts`, `space-download-stream.ts`,
//! `space-cloud-delegation.ts` and `space-cloud-index-write-signature.ts` asked
//! these rules of the core). What the stand-in storage saw must follow from the
//! core's answers; the limits stand as the web had them.

mod people_rig;

use aregoland_core::viewmodel::{AppModel, Card};
use people_rig::*;
use serde_json::{json, Map, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-downloads-small.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// A question of card 6's part `roles`.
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

fn cloud(m: &AppModel, part: &str, q: Value) -> Value {
    match m.query(Card::Cloud, json!({ part: q })).unwrap_or_else(|e| panic!("{part}: {e}")) {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        other => other,
    }
}

fn step<'a>(v: &'a Value, list: &str, name: &str) -> &'a Value {
    v[list].as_array().unwrap().iter().find(|s| s["name"] == name).unwrap_or_else(|| panic!("no {list} {name}"))
}

fn logged(s: &Value, kind: &str) -> Vec<Value> {
    s["log"].as_array().unwrap().iter().filter(|x| x[0] == kind).map(|x| x[1].clone()).collect()
}

#[test]
fn a_replaced_entry_and_its_keys() {
    let v = doc();
    let r = rig();
    let (house, base) = (v["house"].clone(), v["baseKey"].as_str().unwrap().to_string());
    assert_eq!(roles(&r.m, "downloadStorageKey", json!({ "spaceId": house, "entryId": "scdl-a" })), json!(base));
    // The first draw collides with the old key: drawn again.
    let prev = format!("{base}.raaaaaaaaaaaa");
    let key = |draw: &str| roles(&r.m, "downloadReplacementKey", json!({ "spaceId": house, "entryId": "scdl-a", "previousKey": prev, "draw": draw }));
    assert_eq!(key("aaaaaaaaaaaa"), Value::Null);
    let replaced = step(&v, "put", "a replaced entry: never the old key (the first drawn one collides)");
    assert_eq!(json!([key("bbbbbbbbbbbb")]), json!(logged(replaced, "upload")));
    assert_eq!(replaced["ret"]["storageKey"], key("bbbbbbbbbbbb"));
    // Which key a bound entry takes.
    let pick = |acc: &str, given: bool, stored: bool| roles(&r.m, "downloadEntryKeyPick", json!({ "access": acc, "given": given, "stored": stored }));
    assert_eq!(pick("bound", true, false), json!("given"));
    assert_eq!(v["keyFacts"]["givenTaken"], json!(true));
    assert_eq!(pick("bound", false, true), json!("stored"));
    assert_eq!(v["keyFacts"]["storedReused"], json!(true));
    assert_eq!(pick("bound", false, false), json!("fresh"));
    assert_eq!((v["keyFacts"]["freshDiffers"].clone(), v["keyFacts"]["freshStored"].clone()), (json!(true), json!(true)));
    assert_eq!(pick("open", true, true), Value::Null);
    assert_eq!(step(&v, "put", "a new open entry")["ret"]["entryKeyId"], Value::Null);
    // A failed chunked upload takes down exactly what it wrote.
    let failed = step(&v, "put", "a chunked bound upload failing at its third piece: what it wrote goes");
    let dkey = roles(&r.m, "downloadStorageKey", json!({ "spaceId": house, "entryId": "scdl-d" }));
    assert_eq!(roles(&r.m, "downloadRollbackKeys", json!({ "baseKey": dkey, "written": logged(failed, "upload").len() })), json!(logged(failed, "delete")));
}

#[test]
fn superseded_objects() {
    let v = doc();
    let r = rig();
    let house = v["house"].clone();
    let base = roles(&r.m, "downloadStorageKey", json!({ "spaceId": house, "entryId": "scdl-s" }));
    let current = json!({ "id": "scdl-s", "spaceId": house, "storageKey": format!("{}.rnew", base.as_str().unwrap()), "sizeBytes": 1000 });
    assert_eq!(v["saved"], json!(true));
    let piece = 8 * 1024 * 1024;
    let cases = [
        ("no current entry", json!({ "spaceId": house, "storageKey": "k-old" }), Value::Null),
        ("the same storage key", current.clone(), current.clone()),
        ("another house", json!({ "spaceId": "sp-other", "storageKey": "k-x" }), current.clone()),
        ("a new storage key: the old objects go", json!({ "spaceId": house, "storageKey": base, "sizeBytes": 1000 }), current.clone()),
        ("a chunked old one beside a chunked new one", json!({ "spaceId": house, "storageKey": base, "sizeBytes": 2 * piece, "chunkBytes": piece }), current.clone()),
    ];
    for (name, prev, cur) in cases {
        let s = step(&v, "superseded", name);
        let plan = roles(&r.m, "downloadSuperseded", json!({ "previous": prev, "current": cur }));
        assert_eq!(plan["drop"], s["ret"], "{name}");
        let keep: Vec<Value> = plan["keep"].as_array().unwrap().clone();
        let gone: Vec<Value> = if plan["drop"] == true {
            roles(&r.m, "downloadObjectKeys", json!({ "entry": prev })).as_array().unwrap().iter().filter(|k| !keep.contains(k)).cloned().collect()
        } else {
            Vec::new()
        };
        assert_eq!(json!(gone), json!(logged(s, "delete")), "{name}");
    }
}

#[test]
fn the_decrypt_branch() {
    let v = doc();
    let r = rig();
    // name → (access, key given, the bytes' hash fits).
    let cases = [
        ("an open entry", "open", false, true),
        ("an open entry with other bytes", "open", false, false),
        ("a bound entry with its key", "bound", true, true),
        ("a bound entry without its key", "bound", false, true),
        ("a bound entry with another key", "bound", true, true),
        ("a bound entry whose bytes are not the record's", "bound", true, false),
        ("an unknown access reads as open", "weird", false, true),
    ];
    for (name, acc, key, fits) in cases {
        let web = &step(&v, "decrypt", name)["ret"];
        let plan = roles(&r.m, "downloadDecryptPlan", json!({ "access": acc, "hasKey": key }));
        match plan.as_str().unwrap() {
            "space_download_no_entry_key" => assert_eq!(web["throws"], plan, "{name}"),
            "decrypt" if name.contains("another key") => assert!(web["throws"].is_string(), "{name}: the key does not open"),
            _ => {
                let h = "a".repeat(64);
                let ok = roles(&r.m, "downloadHashOk", json!({ "hash": h, "contentHash": if fits { h.clone() } else { "b".repeat(64) } }));
                if ok == json!(true) {
                    assert_eq!(web["bytes"], json!(300), "{name}");
                } else {
                    assert_eq!(web["throws"], json!("space_download_hash_mismatch"), "{name}");
                }
            }
        }
    }
}

#[test]
fn the_delegation_checks_and_the_limits() {
    let v = doc();
    let r = rig();
    let shape = |g: Value| cloud(&r.m, "houseProofs", json!({ "q": "grantShape", "grant": g.to_string() }));
    // Another version is refused before the founder is asked; version 1 asks it.
    assert_eq!(shape(json!({ "v": 2 })), json!(false));
    assert_eq!(step(&v, "grants", "another version")["founderAsked"], json!(0));
    assert_eq!(shape(json!({ "v": 1, "space_id": "s" })), json!(true));
    assert_eq!(step(&v, "grants", "a founder check that says no")["founderAsked"], json!(1));
    assert_eq!(shape(Value::Null), json!(false));
    for g in v["grants"].as_array().unwrap() {
        assert_eq!(g["ret"], json!(false), "{}", g["name"]);
    }
    // The limits and names the web had (5201i: only the core's now).
    let c = cloud(&r.m, "houseProofs", json!({ "q": "constants" }));
    assert_eq!((c["capManage"].clone(), c["defaultTtlDays"].clone()), (json!("manage"), json!(30.0)));
    assert_eq!(c["selfCreatedKinds"], json!(["folder", "file", "download"]));
    assert_eq!(c["createProofCutoffIso"], json!("2026-10-14T00:00:00Z"));
    for (k, want) in [("folder", true), ("file", true), ("download", true), ("fileVersion", false), ("tag", false)] {
        assert_eq!(cloud(&r.m, "houseProofs", json!({ "q": "selfCreated", "kind": k })), json!(want), "{k}");
    }
    let l = roles(&r.m, "downloadLimits", json!({}));
    assert_eq!(l, json!({ "chunkBytes": 8388608, "openSingleMaxBytes": 1073741824, "openSingleWarnBytes": 268435456, "chunkHeaderBytes": 48, "chunkOverheadBytes": 80 }));
    let s = cloud(&r.m, "streamRules", json!({ "q": "limits" }));
    assert_eq!(s, json!({ "maxCachedChunks": 4, "maxRangeSpanBytes": 8388608, "nativeFullMaxBytes": 67108864 }));
}
