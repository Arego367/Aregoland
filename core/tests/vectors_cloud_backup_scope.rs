//! The backup scope and status against the web app's vectors
//! (cloud-backup-scope.json, 3835ai card 10; writer
//! `scripts/native-shared/vectors/cloud-backup-scope.ts`, written before the
//! web ran them on the core). The tile table the screens describe is the
//! core's; every stored choice reads the same, every tile set stores the same,
//! every question per category and media kind answers the same; every status
//! reads the same, and a timeline of runs records, tells and stores the same.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/cloud-backup-scope.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn text(v: &Value) -> Value {
    v.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null)
}

#[test]
fn every_scope_and_status_rule_as_the_web_did_it() {
    let v = vectors();
    let store = Arc::new(MemoryStore::default());
    let m = std::cell::RefCell::new(AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) }));
    let ask = |q: Value| m.borrow().query(Card::Cloud, json!({ "backupRules": q })).unwrap();
    let set_raw = |raw: &Value| match raw.as_str() {
        Some(t) => store.put(&keys::AREGOLAND_CLOUD_BACKUP_SCOPE, t.as_bytes()).unwrap(),
        None => store.remove(&keys::AREGOLAND_CLOUD_BACKUP_SCOPE).unwrap(),
    };
    let stored = || store.get(&keys::AREGOLAND_CLOUD_BACKUP_SCOPE).unwrap().map(|b| String::from_utf8(b).unwrap());

    // The table the screens describe is the core's.
    assert_eq!(ask(json!({ "q": "tiles" })), text(&v["tiles"]), "the tile table");
    let ids: Vec<Value> = text(&v["tiles"]).as_array().unwrap().iter().flat_map(|t| t["categories"].as_array().unwrap().clone()).collect();
    assert_eq!(json!(ids), v["categoryIds"]);

    for s in v["scopes"].as_array().unwrap() {
        set_raw(&s["raw"]);
        let what = format!("scope {}", s["raw"]);
        assert_eq!(text(&ask(json!({ "q": "scope" }))), text(&s["scope"]), "{what}");
        assert_eq!(json!(stored()), s["stored"], "{what}: stored");
        for a in s["asks"].as_array().unwrap() {
            let c = &a["c"];
            assert_eq!(ask(json!({ "q": "shouldBackup", "category": c })), a["backup"], "{what} backup {c}");
            assert_eq!(ask(json!({ "q": "shouldLoad", "category": c })), a["load"], "{what} load {c}");
            let kinds: Vec<Value> = ["photo", "voice", "file"].iter().map(|k| ask(json!({ "q": "syncKind", "category": c, "kind": k }))).chain([ask(json!({ "q": "syncKind", "category": c }))]).collect();
            assert_eq!(json!(kinds), a["kinds"], "{what} kinds {c}");
            assert_eq!(ask(json!({ "q": "tileOf", "category": c })), a["tile"], "{what} tile {c}");
        }
    }

    set_raw(&Value::Null);
    for t in v["tileSets"].as_array().unwrap() {
        let ret = m.borrow_mut().act(Card::Cloud, json!({ "backupRules": { "op": "setTile", "id": t["id"], "patch": t["patch"] } })).unwrap();
        assert_eq!(text(&ret), text(&t["ret"]), "set {} {}", t["id"], t["patch"]);
        assert_eq!(json!(stored()), t["stored"], "set {} {}: stored", t["id"], t["patch"]);
    }

    for r in v["statusReads"].as_array().unwrap() {
        assert_eq!(ask(json!({ "q": "parseStatus", "raw": r["raw"] })), r["ret"], "status {}", r["raw"]);
    }
    for c in v["causes"].as_array().unwrap() {
        assert_eq!(ask(json!({ "q": "classify", "errors": c["errors"] })), c["ret"], "cause {}", c["errors"]);
    }

    let mut st: Option<String> = None;
    for step in v["timeline"].as_array().unwrap() {
        let now = &step["now"];
        let what = format!("{} at {}", step["op"], now);
        match step["op"].as_str().unwrap() {
            "run" => {
                let arg = text(&step["arg"]);
                let mut q = json!({ "q": "record", "before": st, "now": now });
                if arg.get("thrown").is_some() {
                    q["thrown"] = arg["thrown"].clone();
                } else {
                    let saved = arg["uploaded"].as_array().unwrap().len() as f64 + arg["binary"]["uploaded"].as_f64().unwrap();
                    q["ran"] = arg["ran"].clone();
                    q["errors"] = json!(arg["failed"].as_array().unwrap().iter().map(|f| f["error"].clone()).collect::<Vec<_>>());
                    q["saved"] = json!(saved);
                    q["deferred"] = arg["deferred"].clone();
                }
                let out = ask(q);
                assert_eq!(out["status"], step["ret"], "{what}");
                assert_eq!(out["save"].as_bool().unwrap(), !step["events"].as_array().unwrap().is_empty(), "{what}: stored or not");
                if out["save"] == json!(true) {
                    st = Some(out["status"].as_str().unwrap().to_string());
                }
            }
            "tell" => {
                let status = ask(json!({ "q": "parseStatus", "raw": st }));
                assert_eq!(ask(json!({ "q": "shouldTell", "status": status, "now": now })), step["ret"], "{what}");
            }
            "told" => st = Some(ask(json!({ "q": "told", "before": st, "now": now })).as_str().unwrap().to_string()),
            other => panic!("unknown op {other}"),
        }
        assert_eq!(json!(st), step["stored"], "{what}: stored");
    }
}
