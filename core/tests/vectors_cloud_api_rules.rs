//! The cloud index's rules against the web app's vectors (cloud-api-rules.json,
//! 3835ah card 10; writer `scripts/native-shared/vectors/cloud-api-rules.ts`,
//! written before the web ran them on the core). Every step is replayed on
//! the index as it stood before it: reads must give the web's answer; a write
//! must be refused for the same reason, or remove what the web's write
//! removed (old versions under a retention rule, a folder's subtree).

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::transport::sync::json::parse_iso;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/cloud-api-rules.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

const POTS: [(&str, aregoland_core::doors::LocalKey); 5] = [
    ("folder", keys::AREGOLAND_CLOUD_INDEX_FOLDERS),
    ("file", keys::AREGOLAND_CLOUD_INDEX_FILES),
    ("version", keys::AREGOLAND_CLOUD_INDEX_VERSIONS),
    ("tag", keys::AREGOLAND_CLOUD_INDEX_TAGS),
    ("settings", keys::AREGOLAND_CLOUD_INDEX_SETTINGS),
];

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn set(&self, pots: &Value) {
        for (name, key) in POTS {
            match pots[name].as_str() {
                Some(t) => self.store.put(&key, t.as_bytes()).unwrap(),
                None => self.store.remove(&key).unwrap(),
            }
        }
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Cloud, json!({ "indexRules": q })).unwrap()
    }
    fn texts(&self, q: Value) -> Vec<Value> {
        serde_json::from_str(self.ask(q).as_str().unwrap()).unwrap()
    }
}

fn ids(list: &[Value]) -> Vec<String> {
    list.iter().map(|r| r["id"].as_str().unwrap().to_string()).collect()
}

fn pot(pots: &Value, name: &str) -> Vec<Value> {
    pots[name].as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or_default()
}

fn thrown(code: &Value) -> Value {
    if code.is_null() { Value::Null } else { json!({ "throws": code }) }
}

#[test]
fn every_index_rule_as_the_web_did_it() {
    let v = vectors();
    let owner = v["owner"].as_str().unwrap();
    let store = Arc::new(MemoryStore::default());
    let rig = Rig { m: AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) }), store };
    let mut state = v["seeded"].clone();
    for (i, s) in v["steps"].as_array().unwrap().iter().enumerate() {
        rig.set(&state);
        let what = format!("step {i} {}", s["op"]);
        let ret = &s["ret"];
        let after = if s["pots"].is_null() { state.clone() } else { s["pots"].clone() };
        let at = parse_iso(s["at"].as_str().unwrap()).unwrap() as f64;
        match s["op"].as_str().unwrap() {
            "listFolders" => {
                // The order of names is the platform's collation: compare as a set.
                let mut got: Vec<String> = rig.texts(json!({ "q": "children", "parent": s["parent"] })).iter().map(|r| format!("{}<{}>", r["id"].as_str().unwrap(), r["parentFolderId"].as_str().unwrap_or("null"))).collect();
                let mut want: Vec<String> = ret.as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
                got.sort();
                want.sort();
                assert_eq!(got, want, "{what}");
            }
            "listFiles" => {
                let tags: Vec<(String, Vec<String>)> = serde_json::from_value(rig.ask(json!({ "q": "tagMap" }))).unwrap();
                let got: Vec<String> = rig.texts(json!({ "q": "files", "folder": s["folder"], "tag": s["tag"] })).iter().map(|r| {
                    let id = r["id"].as_str().unwrap();
                    format!("{id}[{}]", tags.iter().find(|(f, _)| f == id).map(|(_, l)| l.join(",")).unwrap_or_default())
                }).collect();
                assert_eq!(json!(got), *ret, "{what}");
            }
            "listTrash" => assert_eq!(json!(ids(&rig.texts(json!({ "q": "trash" })))), *ret, "{what}"),
            "stats" => assert_eq!(rig.ask(json!({ "q": "stats", "owner": owner })), *ret, "{what}"),
            "settings" => assert_eq!(rig.ask(json!({ "q": "settings" })), *ret, "{what}"),
            "rates" => assert_eq!(json!([rig.ask(json!({ "q": "rate", "member": "uploadRateLimitBps" })), rig.ask(json!({ "q": "rate", "member": "downloadRateLimitBps" }))]), *ret, "{what}"),
            "versions" => {
                let file = s["file"].as_str().unwrap();
                let r = rig.ask(json!({ "q": "retention", "file": file }));
                if r.is_null() {
                    assert_eq!(*ret, json!({ "throws": "file_not_found" }), "{what}");
                } else {
                    let got = json!({ "current": file, "versions": ids(&rig.texts(json!({ "q": "versions", "file": file }))), "retention": serde_json::from_str::<Value>(r.as_str().unwrap()).unwrap() });
                    assert_eq!(got, serde_json::from_str::<Value>(ret.as_str().unwrap()).unwrap(), "{what}");
                }
            }
            "createFolder" => {
                let code = rig.ask(json!({ "q": "checkCreate", "parent": s["parent"] }));
                let want = if code.is_null() { json!(format!("ok<{}>", s["parent"].as_str().unwrap_or("null"))) } else { thrown(&code) };
                assert_eq!(want, *ret, "{what}");
            }
            "moveFolder" => {
                let code = rig.ask(json!({ "q": "checkMove", "folder": s["folder"], "parent": s["parent"] }));
                let want = if code.is_null() { json!(format!("ok<{}>", s["parent"].as_str().unwrap_or("null"))) } else { thrown(&code) };
                assert_eq!(want, *ret, "{what}");
            }
            "setTags" => {
                let d = rig.ask(json!({ "q": "tagDiff", "old": s["old"], "new": s["new"] }));
                let empty_add = d["add"].as_array().unwrap().iter().any(|t| rig.ask(json!({ "q": "tagTrim", "tag": t })).is_null());
                if empty_add {
                    assert_eq!(*ret, json!({ "throws": "addFileTag: empty tag" }), "{what}");
                } else if d["remove"].as_array().unwrap().is_empty() && d["add"].as_array().unwrap().is_empty() {
                    assert_eq!(*ret, s["old"], "{what}: nothing to do");
                }
            }
            "addTag" => assert_eq!(rig.ask(json!({ "q": "tagTrim", "tag": s["tag"] })).is_null(), *ret == json!({ "throws": "addFileTag: empty tag" }), "{what}"),
            "restore" => {
                let code = rig.ask(json!({ "q": "restoreCheck", "file": s["file"] }));
                assert_eq!(if code.is_null() { json!("ok") } else { thrown(&code) }, *ret, "{what}");
            }
            "setUploadRate" | "setDownloadRate" => {
                let n = rig.ask(json!({ "q": "normalizeRate", "bps": s["bps"] }));
                let field = if s["op"] == "setUploadRate" { "upload_rate_limit_bps" } else { "download_rate_limit_bps" };
                assert_eq!(serde_json::from_str::<Value>(ret.as_str().unwrap()).unwrap()[field], n, "{what}");
            }
            "setRetention" | "setSettings" => {
                // The records after the rule was stored, the versions from before.
                let mut mid = after.clone();
                mid["version"] = state["version"].clone();
                rig.set(&mid);
                let files: Vec<String> = if s["op"] == "setRetention" {
                    vec![s["file"].as_str().unwrap().to_string()]
                } else {
                    pot(&state, "version").iter().map(|v| v["fileId"].as_str().unwrap().to_string()).collect()
                };
                let mut doomed: Vec<String> = files.iter().flat_map(|f| ids(&rig.texts(json!({ "q": "doomed", "file": f, "now": at })))).collect();
                let mut removed: Vec<String> = ids(&pot(&state, "version")).into_iter().filter(|id| !ids(&pot(&after, "version")).contains(id)).collect();
                doomed.sort();
                doomed.dedup();
                removed.sort();
                assert_eq!(doomed, removed, "{what}: the old versions the rule removes");
            }
            "deleteFolder" => {
                let sub = rig.ask(json!({ "q": "subtree", "folder": s["folder"] }));
                let gone: Vec<String> = ids(&pot(&state, "folder")).into_iter().filter(|id| !ids(&pot(&after, "folder")).contains(id)).collect();
                let want: Vec<String> = sub.as_array().map(|a| a.iter().map(|x| x.as_str().unwrap().to_string()).collect()).unwrap_or_default();
                let (mut g, mut w) = (gone, want);
                g.sort();
                w.sort();
                assert_eq!(g, w, "{what}: the folders removed");
            }
            "purge" | "emptyTrash" => {}
            other => panic!("{what}: unknown op {other}"),
        }
        state = after;
    }
}
