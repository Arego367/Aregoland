//! Offload and previews against the web app's vectors (cloud-offload.json,
//! 3835ak card 10; writer `scripts/native-shared/vectors/cloud-offload.ts`,
//! written before the web ran them on the core): every extension, filter,
//! match, plan, preview entry, data URL, pressure and order gives the same.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::Cloud, json!({ "offload": q })).unwrap()
}

fn text(v: &Value) -> Value {
    serde_json::from_str(v.as_str().unwrap()).unwrap()
}

#[test]
fn every_offload_rule_as_the_web_did_it() {
    let p = format!("{}/../native/shared/generated/vectors/cloud-offload.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let raw = |r: &Value| if r == "undefined" { Value::Null } else { r.clone() };

    for n in v["normalized"].as_array().unwrap() {
        assert_eq!(ask(&m, json!({ "q": "normalizeExtension", "raw": n["raw"] })), n["ret"], "{n}");
    }
    for e in v["extensions"].as_array().unwrap() {
        assert_eq!(ask(&m, json!({ "q": "extensionOf", "name": e["name"] })), e["ret"], "{e}");
    }
    let files = text(&v["files"]);
    for f in v["filters"].as_array().unwrap() {
        let got = ask(&m, json!({ "q": "filter", "filter": raw(&f["raw"]) }));
        assert_eq!(got, f["ret"], "filter {}", f["raw"]);
        assert_eq!(ask(&m, json!({ "q": "isEmpty", "filter": got })), f["empty"], "empty {}", f["raw"]);
        assert_eq!(ask(&m, json!({ "q": "matches", "filter": got, "files": files })), f["matches"], "matches {}", f["raw"]);
    }
    for e in v["emptiness"].as_array().unwrap() {
        assert_eq!(ask(&m, json!({ "q": "isEmpty", "filter": raw(&e["raw"]) })), e["ret"], "{e}");
    }
    let entries = text(&v["entries"]);
    let p = ask(&m, json!({ "q": "plan", "entries": entries }));
    let pick = |k: &str| json!(p[k].as_array().unwrap().iter().map(|i| entries[i.as_u64().unwrap() as usize].clone()).collect::<Vec<_>>());
    let plan = json!({ "cleanable": pick("cleanable"), "needsUpload": pick("needsUpload"), "alreadyClean": pick("alreadyClean"), "cleanableBytes": p["cleanableBytes"], "needsUploadBytes": p["needsUploadBytes"] });
    assert_eq!(plan, text(&v["plan"]), "plan");
    for e in v["previewEntries"].as_array().unwrap() {
        let q = json!({ "q": "previewEntry", "entry": if e["entry"] == "null" { Value::Null } else { e["entry"].clone() }, "owner": e["owner"], "contentKey": e["contentKey"] });
        assert_eq!(ask(&m, q), e["ret"], "{e}");
    }
    for d in v["dataUrls"].as_array().unwrap() {
        assert_eq!(ask(&m, json!({ "q": "isDataUrl", "text": d["text"] })), d["ret"], "{d}");
    }
    for p in v["pressure"].as_array().unwrap() {
        assert_eq!(ask(&m, json!({ "q": "pressureToFree", "usage": p["usage"], "limit": p["limit"] })).as_f64(), p["ret"].as_f64(), "{p}");
    }
    assert_eq!(ask(&m, json!({ "q": "coldestOrder", "stamps": v["stamps"] })), v["order"]);
}
