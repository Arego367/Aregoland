//! Card 6's signed roles against the web app's vectors (house-roles.json,
//! 4010c; writer `scripts/native-shared/vectors/house-roles.ts`, written
//! before the web ran them on the core). Every case replays through the JSON
//! face the way the adapter calls it: the signature checks are asked of the
//! core's own account card (card 2: the stored chain, the hand-over
//! approval), the records this device signs are answered from what the web
//! read of the device and the strings it signed — and the answer is the same,
//! byte for byte.

use std::sync::Arc;

use aregoland_core::js::parse_iso;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-roles.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model(at: f64) -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || at as i64) };
    AppModel::new(cx)
}

/// The arguments of a need: JSON text each, `null` = `undefined`.
fn texts(need: &Value) -> Vec<Value> {
    need["args"].as_array().unwrap().clone()
}

fn named(names: &[&str], args: &[Value]) -> Map<String, Value> {
    let mut m = Map::new();
    for (k, v) in names.iter().zip(args) {
        if v.is_string() {
            m.insert((*k).into(), v.clone());
        }
    }
    m
}

/// `Date.parse` of the few forms the cases carry.
fn date_parse(s: &str) -> Value {
    if let Some(ms) = parse_iso(s) {
        return json!(ms as f64);
    }
    let b = s.as_bytes();
    if b.len() == 10 && b[4] == b'-' && b[7] == b'-' {
        if let Some(ms) = parse_iso(&format!("{s}T00:00:00.000Z")) {
            return json!(ms as f64);
        }
    }
    Value::Null
}

/// One need answered: the account card for the checks, the case for the device.
fn answer(account: &AppModel, c: &Value, need: &Value) -> Value {
    let a = texts(need);
    let name = c["name"].as_str().unwrap();
    let parsed = |i: usize| -> Value { a[i].as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null) };
    match need["fn"].as_str().unwrap() {
        "chain" => {
            let mut q = named(&["sender", "identity", "account", "cert", "payload", "sig"], &a);
            q.insert("q".into(), json!("chain"));
            q.insert("stored".into(), json!(true));
            account.query(Card::Account, json!({ "cert": q })).unwrap()
        }
        "approval" => {
            let mut q = named(&["approval", "urkunde", "keys"], &a);
            q.insert("q".into(), json!("approval"));
            account.query(Card::Account, json!({ "founder": q })).unwrap()
        }
        "retired" => json!(false),
        "dateParse" => date_parse(parsed(0).as_str().unwrap()),
        "signer" => c["device"]["signer"].clone(),
        "founder" => c["device"]["founder"].clone(),
        "sibling" => c["device"]["sibling"].clone(),
        "cert" => c["device"]["cert"].clone(),
        "sign" => {
            let canonical = parsed(0);
            let s = c["signed"].as_array().unwrap().iter().find(|s| s[0] == canonical).unwrap_or_else(|| panic!("{name}: the web never signed {canonical}"));
            s[1].clone()
        }
        f => panic!("{name}: unknown need {f}"),
    }
}

#[test]
fn house_roles_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 200, "house-roles.json: {} cases", cases.len());
    let account = model(0.0);
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let now = c["now"].as_f64().unwrap();
        let m = model(now);
        let mut args: Map<String, Value> = c["args"].as_object().unwrap().clone();
        args.insert("clock".into(), json!(now.to_string()));
        let mut answers = Map::new();
        let mut rounds = 0;
        let got = loop {
            rounds += 1;
            assert!(rounds < 400, "{name}: still asking");
            let mut q = args.clone();
            q.insert("q".into(), json!(c["fn"]));
            q.insert("answers".into(), Value::Object(answers.clone()));
            match m.query(Card::House, json!({ "roles": q })) {
                Ok(v) if v.get("need").is_some() => {
                    for n in v["need"].as_array().unwrap() {
                        let k = n["key"].as_str().unwrap().to_string();
                        assert!(!answers.contains_key(&k), "{name}: asked twice: {k}");
                        answers.insert(k, answer(&account, c, n));
                    }
                }
                Ok(Value::String(t)) => break Value::String(t),
                Ok(Value::Null) => break Value::Null,
                Ok(other) => panic!("{name}: answer {other}"),
                Err(CoreError::Refused("people-type-error")) => break json!("throws TypeError"),
                Err(e) => panic!("{name}: {e:?}"),
            }
        };
        assert_eq!(got, c["ret"], "{name}");
    }
}
