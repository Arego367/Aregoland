//! House cloud, slice f, against the web app's vectors
//! (house-download-open.json, 4015f; writer
//! `scripts/native-shared/vectors/house-download-open.ts`, written before the
//! web ran them on the core): how a bound content is shown and what this
//! device carries on the blob way, through the JSON face; the errors' names
//! and members are the web's (the adapter throws them on the core's word).

use std::sync::Arc;

use aregoland_core::cards::house::download_open as dopen;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-download-open.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn op(m: &AppModel, name: &str, args: &[(&str, String)]) -> Result<Value, String> {
    let mut q: Map<String, Value> = args.iter().map(|(k, v)| ((*k).to_string(), json!(v))).collect();
    q.insert("q".into(), json!(name));
    q.insert("clock".into(), json!("0"));
    q.insert("answers".into(), json!({}));
    let out = m.query(Card::House, json!({ "roles": q })).map_err(|e| format!("{e:?}"))?;
    Ok(serde_json::from_str(out.as_str().unwrap()).unwrap())
}

#[test]
fn house_download_open_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 60, "house-download-open.json: {} cases", cases.len());
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let ret = c["ret"].as_str().unwrap_or("null");
        let arg = |k: &str| c["args"][k].as_str().map(str::to_string);
        match c["fn"].as_str().unwrap() {
            "viewerShapeFor" => {
                let args: Vec<(&str, String)> = arg("mimeType").map(|v| vec![("mimeType", v)]).unwrap_or_default();
                match op(&m, "viewerShapeFor", &args) {
                    Ok(v) => assert_eq!(v, serde_json::from_str::<Value>(ret).unwrap(), "{name}"),
                    Err(e) => assert!(ret == "throws TypeError" && e.contains("type-error"), "{name}: {e} / {ret}"),
                }
            }
            "blobViewLimitBytes" => {
                // What JSON cannot carry, the adapter hands over as JavaScript would read it.
                let memory = match c["args"]["deviceMemoryLabel"].as_str().map(|l| serde_json::from_str::<String>(l).unwrap()).as_deref() {
                    Some("no navigator") | Some("no deviceMemory") | Some("NaN") => None,
                    Some("Infinity") => Some(f64::MAX.to_string()),
                    _ => arg("deviceMemory"),
                };
                let args: Vec<(&str, String)> = memory.map(|v| vec![("deviceMemory", v)]).unwrap_or_default();
                assert_eq!(op(&m, "blobViewLimitBytes", &args).unwrap(), serde_json::from_str::<Value>(ret).unwrap(), "{name}");
            }
            "constant" => match serde_json::from_str::<String>(&arg("name").unwrap()).unwrap().as_str() {
                "BLOB_VIEW_MAX_BYTES" => assert_eq!(ret.parse::<f64>().unwrap(), dopen::BLOB_VIEW_MAX_BYTES, "{name}"),
                "DOWNLOAD_STORE_ISSUE_EVENT" => assert_eq!(ret, "\"aregoland-space-download-store-issue\"", "{name}"),
                other => panic!("{other}"),
            },
            "error" => {
                let e: Value = serde_json::from_str(ret).unwrap();
                assert!(e["name"].as_str().unwrap().ends_with("Error") && e["message"].as_str().unwrap().starts_with("space_download_"), "{name}");
            }
            other => panic!("{name}: unknown fn {other}"),
        }
    }
}
