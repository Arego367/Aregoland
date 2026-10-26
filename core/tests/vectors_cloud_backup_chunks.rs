//! A large backup element in parts against the web app's vectors
//! (cloud-backup-chunks.json, 3835bf card 10; writer
//! `scripts/native-shared/vectors/cloud-backup-chunks.ts`, written before the
//! web ran them on the core): every size and count, path, object id, head,
//! part check and manifest check gives the same — and the objects the web's
//! upload wrote (encryption the identity) are the ones the core builds.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/cloud-backup-chunks.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::Cloud, json!({ "backupChunks": q })).unwrap()
}

/// `{ok: JSON text}` / `{throws: "ChunkedBinaryError: …"}` as the writer recorded it.
fn recorded(v: &Value) -> Result<Value, String> {
    match v.get("ok") {
        Some(t) => Ok(serde_json::from_str(t.as_str().unwrap()).unwrap()),
        None => Err(v["throws"].as_str().unwrap().trim_start_matches("ChunkedBinaryError: ").to_string()),
    }
}

fn core(v: Value) -> Result<Value, String> {
    match v.get("ok") {
        Some(x) => Ok(x.clone()),
        None => Err(v["throws"].as_str().unwrap().to_string()),
    }
}

const KEY: &str = "Aregoland-Dateien/Tagebuch/diary/aXRlbQ.1792584000000.ZA.bcv1";

#[test]
fn every_part_rule_as_the_web_did_it() {
    let v = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let meta = json!({ "itemId": "item", "updatedAt": "2026-10-21T12:00:00.000Z", "deviceId": "AC-DEV" });

    for s in v["sizes"].as_array().unwrap() {
        let cs = ask(&m, json!({ "q": "sizeFor", "size": s["size"] }));
        assert_eq!(cs, s["chunkSize"], "size {}", s["size"]);
        assert_eq!(ask(&m, json!({ "q": "partCount", "size": s["size"], "chunkSize": cs })), s["parts"], "parts {}", s["size"]);
    }
    for c in v["counts"].as_array().unwrap() {
        assert_eq!(ask(&m, json!({ "q": "partCount", "size": c["size"], "chunkSize": c["chunkSize"] })), c["ret"], "count {c}");
    }
    for k in v["keys"].as_array().unwrap() {
        let key = &k["key"];
        for (field, index) in [("part0", 0), ("part12", 12), ("big", 1_234_567_890)] {
            assert_eq!(core(ask(&m, json!({ "q": "partKey", "key": key, "index": index }))), recorded(&k[field]), "{field} {key}");
        }
        assert_eq!(core(ask(&m, json!({ "q": "partKeys", "key": key, "parts": 3 }))), recorded(&k["all"]), "all {key}");
        assert_eq!(ask(&m, json!({ "q": "objectId", "key": key })), k["id"], "id {key}");
    }
    let id = v["objectId"].as_str().unwrap();
    assert_eq!(ask(&m, json!({ "q": "objectId", "key": KEY })), id);
    for h in v["heads"].as_array().unwrap() {
        let head = ask(&m, json!({ "q": "head", "objectId": id, "index": h["index"], "total": h["total"] }));
        assert_eq!(format!("{}0102030405", head.as_str().unwrap()), h["ret"].as_str().unwrap(), "head {h}");
    }
    for d in v["decodes"].as_array().unwrap() {
        let plain = d["plain"].as_str().unwrap();
        let first = &plain[..plain.len().min(56)];
        let r = ask(&m, json!({ "q": "check", "objectId": id, "index": d["index"], "total": d["total"], "first": first, "len": plain.len() / 2 }));
        let got = if r.is_null() { Ok(json!(plain[56..].to_string())) } else { Err(r.as_str().unwrap().to_string()) };
        assert_eq!(got, recorded(&d["ret"]), "part {}", d["name"]);
    }
    for mf in v["manifests"].as_array().unwrap() {
        let expected = mf.get("expected").map(|e| serde_json::from_str::<Value>(e.as_str().unwrap()).unwrap()).unwrap_or(meta.clone());
        let r = core(ask(&m, json!({ "q": "manifest", "text": mf["text"], "itemId": expected["itemId"], "updatedAt": expected["updatedAt"], "deviceId": expected["deviceId"] })));
        // The web hands back the parsed object; the vector holds its JSON.stringify.
        let r = r.map(|t| serde_json::from_str::<Value>(t.as_str().unwrap()).unwrap());
        assert_eq!(r, recorded(&mf["ret"]), "manifest {}", mf["text"]);
    }

    // The upload's objects: the old manifest down, the part (head + bytes), the manifest last.
    let t = &v["transfer"];
    let item = t["item"].as_str().unwrap();
    let size = item.len() / 2;
    let cs = ask(&m, json!({ "q": "sizeFor", "size": size }));
    let parts = ask(&m, json!({ "q": "partCount", "size": size, "chunkSize": cs }));
    assert_eq!(parts, 1);
    let part0 = core(ask(&m, json!({ "q": "partKey", "key": KEY, "index": 0 }))).unwrap();
    let head = ask(&m, json!({ "q": "head", "objectId": id, "index": 0, "total": 1 }));
    let text = ask(&m, json!({ "q": "manifestText", "itemId": "item", "updatedAt": "2026-10-21T12:00:00.000Z", "deviceId": "AC-DEV", "size": size, "chunkSize": cs, "parts": 1 }));
    let manifest_hex: String = text.as_str().unwrap().bytes().map(|b| format!("{b:02x}")).collect();
    let wire: Vec<&str> = t["wire"].as_array().unwrap().iter().map(|w| w.as_str().unwrap()).collect();
    assert_eq!(wire[0], format!("delete {KEY}"));
    assert_eq!(wire[1], format!("put {} {}{item}", part0.as_str().unwrap(), head.as_str().unwrap()));
    assert_eq!(wire[2], format!("put {KEY} {manifest_hex}"));
    assert_eq!(recorded(&t["up"]), Ok(json!({ "parts": 1, "chunkSize": cs })));
    assert_eq!(recorded(&t["swapped"]), Err("chunk_part_wrong_object".into()));
}
