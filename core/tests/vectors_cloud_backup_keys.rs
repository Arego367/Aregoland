//! The backup engine's paths and versions against the web app's vectors
//! (cloud-backup-keys.json, 3835ax card 10; writer
//! `scripts/native-shared/vectors/cloud-backup-keys.ts`, written before the
//! web ran them on the core): every path built and read back, every window,
//! listing meta, sealed note and verdict, and every ranking gives the same.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/cloud-backup-keys.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn text(v: &Value) -> Value {
    v.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null)
}

/// `{"ok": x}` / `{"throws": m}` as the vector writer recorded it (a value or `{throws}`).
fn plain(v: Value) -> Value {
    if let Some(ok) = v.get("ok") { ok.clone() } else { v }
}

#[test]
fn every_path_window_note_and_ranking_as_the_web_did_it() {
    let v = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let ask = |q: Value| m.query(Card::Cloud, json!({ "backupKeys": q })).unwrap();

    for k in v["packageKeys"].as_array().unwrap() {
        assert_eq!(ask(json!({ "q": "packageKey", "folder": k["folder"], "category": k["category"], "device": k["device"] })), k["ret"], "package key {k}");
    }
    for p in v["packageParses"].as_array().unwrap() {
        assert_eq!(text(&ask(json!({ "q": "parsePackageKey", "key": p["key"] }))), text(&p["ret"]), "package parse {}", p["key"]);
    }
    for i in v["items"].as_array().unwrap() {
        let a: Vec<Value> = serde_json::from_str(i["args"].as_str().unwrap()).unwrap();
        let q = |which: &str| json!({ "q": which, "folder": a[0], "category": a[1], "item": a[2], "updatedAt": a[3], "device": a[4], "kind": a[5] });
        assert_eq!(plain(ask(q("elementKey"))), i["single"], "element key {}", i["args"]);
        assert_eq!(plain(ask(q("markerKey"))), i["chunked"], "marker key {}", i["args"]);
    }
    for p in v["prefixes"].as_array().unwrap() {
        assert_eq!(ask(json!({ "q": "elementPrefix", "folder": p["folder"], "category": p["category"] })), p["ret"]);
    }
    let keys: Vec<Value> = v["binaryParses"].as_array().unwrap().iter().map(|p| p["key"].clone()).collect();
    let parsed: Vec<Value> = serde_json::from_str(ask(json!({ "q": "parseElementKeys", "keys": keys })).as_str().unwrap()).unwrap();
    for (p, got) in v["binaryParses"].as_array().unwrap().iter().zip(parsed) {
        assert_eq!(got, text(&p["ret"]), "element parse {}", p["key"]);
    }
    for w in v["windows"].as_array().unwrap() {
        assert_eq!(ask(json!({ "q": "windows", "stamp": w["stamp"] })), json!({ "preNote": w["preNote"], "preBinding": w["preBinding"] }), "window {}", w["stamp"]);
    }
    for l in v["listingMetas"].as_array().unwrap() {
        let o = text(&l["obj"]);
        assert_eq!(text(&ask(json!({ "q": "listingMeta", "key": o["storageKey"], "lastModified": o["lastModified"], "sizeBytes": o["sizeBytes"] }))), text(&l["ret"]), "listing {}", l["obj"]);
    }
    for n in v["notes"].as_array().unwrap() {
        assert_eq!(text(&ask(json!({ "q": "readNote", "payload": n["payload"] }))), text(&n["ret"]), "note {}", n["payload"]);
    }
    for d in v["verdicts"].as_array().unwrap() {
        let meta = text(&d["meta"]);
        let note = text(&d["packet"]);
        let q = json!({
            "q": "verdict", "note": if note.is_null() { Value::Null } else { json!(note.to_string()) },
            "device": meta["deviceId"], "preNote": meta["preZettelEligible"] == json!(true),
            "category": d["contentType"], "seen": d["seen"],
        });
        assert_eq!(text(&ask(q)), text(&d["ret"]), "verdict {d}");
    }
    let r = &v["ranking"];
    let ranked = text(&ask(json!({ "q": "rankPackages", "metas": r["metas"] })));
    let ids: Vec<Value> = ranked.as_array().unwrap().iter().map(|e| json!([e[0], e[1].as_array().unwrap().iter().map(|m| m["storageKey"].clone()).collect::<Vec<_>>()])).collect();
    assert_eq!(json!(ids), text(&r["ranked"]), "ranking per category");
    let newest: Vec<Value> = ranked.as_array().unwrap().iter().map(|e| json!([e[0], e[1][0]["storageKey"]])).collect();
    assert_eq!(json!(newest), text(&r["newest"]), "newest per category");

    // The element ranking: the web asks `accept` per parsed entry, the core orders.
    let listing = text(&v["listing"]);
    let lkeys: Vec<Value> = listing.as_array().unwrap().iter().map(|o| o["storageKey"].clone()).collect();
    let lparsed: Vec<Value> = serde_json::from_str(ask(json!({ "q": "parseElementKeys", "keys": lkeys })).as_str().unwrap()).unwrap();
    let order: Vec<Value> = lparsed.iter().filter(|p| !p.is_null()).map(|p| p["itemId"].clone()).collect();
    assert_eq!(json!(order), v["acceptOrder"], "accept asked in listing order");
    for br in v["binaryRanks"].as_array().unwrap() {
        let accept = |p: &Value| match br["accept"].as_str().unwrap() {
            "all" => true,
            "noVoice" => p["kind"] != "voice",
            _ => p["itemId"] == "other",
        };
        let cands: Vec<Value> = listing.as_array().unwrap().iter().zip(&lparsed).filter(|(_, p)| !p.is_null() && accept(p)).map(|(o, p)| {
            let mut c = json!({ "storageKey": o["storageKey"], "lastModified": o["lastModified"] });
            for (k, val) in p.as_object().unwrap() {
                c[k] = val.clone();
            }
            c
        }).collect();
        let got = text(&ask(json!({ "q": "rankElements", "cands": json!(cands).to_string() })));
        assert_eq!(got, text(&br["ret"]), "element ranking {}", br["accept"]);
    }
    for o in v["objectKeys"].as_array().unwrap() {
        assert_eq!(plain(ask(json!({ "q": "objectKeys", "key": o["key"], "parts": o["parts"] }))), o["ret"], "object keys {o}");
    }
}
