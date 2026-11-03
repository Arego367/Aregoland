//! Card 11.41's owner handover, write side, against the web app's vectors
//! (circle-handover-write.json, 4011r; writer
//! `scripts/native-shared/vectors/circle-handover-write.ts`, written before
//! the web ran it on the core). Each case runs its op with the web's
//! arguments and facts; the web's answers come from the case (`proven`,
//! `accountKey`, `lineage`, `routeCert`, the signatures it made), card 2's
//! checks from the core's own account card. A built chain is the web's, byte
//! for byte; an adopted one hands the circle mirror the very records the web
//! handed it (`writes`).

use std::sync::Arc;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-handover-write.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

fn named(names: &[&str], args: &[Value]) -> Map<String, Value> {
    names.iter().zip(args).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect()
}

fn answer(account: &AppModel, c: &Value, need: &Value) -> Value {
    let a: Vec<Value> = need["args"].as_array().unwrap().clone();
    let name = c["name"].as_str().unwrap();
    match need["fn"].as_str().unwrap() {
        "proven" => {
            let (claimed, peer) = (parsed(&a[0]), parsed(&a[1]));
            let hit = c["proven"].as_array().unwrap().iter().find(|p| p[0] == claimed && p[1] == peer);
            hit.unwrap_or_else(|| panic!("{name}: never answered proven({claimed}, {peer})"))[2].clone()
        }
        "accountKey" => c["accountKey"].clone(),
        "lineage" => c["lineage"].clone(),
        "routeCert" => {
            let from = parsed(&a[1]);
            let hit = c["routeCert"].as_array().unwrap().iter().find(|p| p[0] == from);
            hit.unwrap_or_else(|| panic!("{name}: never answered routeCert({from})"))[1].clone()
        }
        "sign" => {
            let canonical = parsed(&a[0]);
            c["signed"].as_array().unwrap().iter().find(|s| s[0] == canonical).unwrap_or_else(|| panic!("{name}: the web never signed {canonical}"))[1].clone()
        }
        "judgePin" => {
            let mut q = Map::new();
            q.insert("q".into(), json!("judge"));
            q.insert("pin".into(), parsed(&a[0]));
            if let Some(t) = a[1].as_str() {
                q.insert("candidate".into(), json!(t));
            }
            if let Some(t) = a[2].as_str() {
                q.insert("extra".into(), json!(t));
            }
            account.query(Card::Account, json!({ "lineage": q })).unwrap()
        }
        "deviceCert" => {
            let mut q = named(&["deviceId", "identity", "account", "cert"], &a);
            q.insert("q".into(), json!("certificate"));
            q.insert("actor".into(), json!(false));
            account.query(Card::Account, json!({ "cert": q })).unwrap()
        }
        f => panic!("{name}: unknown need {f}"),
    }
}

#[test]
fn circle_handover_write_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 28, "circle-handover-write.json: {} cases", cases.len());
    let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let fun = c["fn"].as_str().unwrap();
        let now = c["now"].as_f64().unwrap() as i64;
        let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now) });
        let mut args = c["args"].as_object().unwrap().clone();
        let facts: &[&str] = if fun == "buildOwnerHandover" { &["me", "meta", "members"] } else { &["meta", "members"] };
        for k in facts {
            if let Some(v) = c["facts"][*k].as_str() {
                args.insert((*k).into(), json!(v));
            }
        }
        let mut answers = Map::new();
        let out = loop {
            let mut q = args.clone();
            q.insert("q".into(), json!(fun));
            q.insert("clock".into(), json!(now.to_string()));
            q.insert("answers".into(), Value::Object(answers.clone()));
            match m.query(Card::House, json!({ "roles": q })) {
                Ok(v) if v.get("need").is_some() => {
                    for n in v["need"].as_array().unwrap() {
                        answers.insert(n["key"].as_str().unwrap().to_string(), answer(&account, c, n));
                    }
                }
                other => break other,
            }
        };
        let text = match out {
            Ok(Value::String(t)) => t,
            Ok(other) => panic!("{name}: answer {other}"),
            Err(CoreError::Refused("people-type-error")) => {
                assert_eq!(c["ret"], json!("throws TypeError"), "{name}");
                continue;
            }
            Err(e) => panic!("{name}: {e:?}"),
        };
        if fun == "buildOwnerHandover" {
            assert_eq!(Value::String(text), c["ret"], "{name}");
            continue;
        }
        // adopt: the answer, then the records the web handed the mirror.
        let got = Jv::parse(&text).unwrap();
        let adopted = matches!(got.get("adopted"), Some(Jv::Bool(true)));
        assert_eq!(json!(adopted.to_string()), c["ret"], "{name}: adopted");
        let writes = c["writes"].as_array().unwrap();
        let first = |op: &str| writes.iter().find(|w| w[0] == op).map(|w| w[1].as_str().unwrap().to_string());
        assert_eq!(got.get("meta").map(Jv::text), first("saveMeta"), "{name}: meta");
        assert_eq!(got.get("members").map(Jv::text), first("saveMembers"), "{name}: members");
    }
}
