//! Card 11.41's owner handover against the web app's vectors
//! (circle-owner-handover.json, 4011b; writer
//! `scripts/native-shared/vectors/circle-owner-handover.ts`, written before
//! the web ran it on the core). Each case runs its one op with the web's
//! arguments; card 2's judgement and certificate check are asked of the
//! core's own account card, the web's callbacks answer from the case's lists
//! (`roots`, `leaving`, `children`). The answer is the web's, byte for byte.

use std::sync::Arc;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-owner-handover.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

fn named(names: &[&str], args: &[Value]) -> Map<String, Value> {
    names.iter().zip(args).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect()
}

fn listed(c: &Value, k: &str, id: &Value) -> Value {
    let list = parsed(&c["args"][k]);
    json!(list.as_array().is_some_and(|l| l.contains(&parsed(id))))
}

fn answer(account: &AppModel, c: &Value, need: &Value) -> Value {
    let a: Vec<Value> = need["args"].as_array().unwrap().clone();
    match need["fn"].as_str().unwrap() {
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
        "isRoot" => listed(c, "roots", &a[0]),
        "isLeaving" => listed(c, "leaving", &a[0]),
        "isKnownChild" => listed(c, "children", &a[0]),
        f => panic!("{}: unknown need {f}", c["name"]),
    }
}

#[test]
fn circle_owner_handover_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 90, "circle-owner-handover.json: {} cases", cases.len());
    let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let fun = c["fn"].as_str().unwrap();
        let now = c["now"].as_f64().unwrap() as i64;
        let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now) });
        let mut args = c["args"].as_object().unwrap().clone();
        for k in ["roots", "leaving", "children"] {
            args.remove(k);
        }
        if fun == "verifyOwnerHandoverChain" {
            args.insert("hasRoot".into(), json!(if c["args"].get("roots").is_some() { "true" } else { "false" }));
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
        let got = match out {
            Ok(Value::String(t)) if fun == "verifyOwnerHandoverChain" && t != "null" => {
                // The adapter answers `raw.slice(start)`.
                let start: usize = t.parse().unwrap();
                let Some(Jv::Arr(raw)) = Jv::parse(c["args"]["raw"].as_str().unwrap()) else { panic!("{name}: raw") };
                Value::String(Jv::Arr(raw[start..].to_vec()).text())
            }
            Ok(Value::String(t)) => Value::String(t),
            Ok(Value::Null) => Value::Null,
            Ok(other) => panic!("{name}: answer {other}"),
            Err(CoreError::Refused("people-type-error")) => json!("throws TypeError"),
            Err(e) => panic!("{name}: {e:?}"),
        };
        assert_eq!(got, c["ret"], "{name}");
    }
}
