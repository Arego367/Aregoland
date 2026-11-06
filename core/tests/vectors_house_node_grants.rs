//! The house node, slice a, against the web app's vectors
//! (house-node-grants.json, 4017a; writer
//! `scripts/native-shared/vectors/house-node-grants.ts`, written before the
//! web ran them on the core). Every case replays through the JSON face: the
//! account-key chain and the retired key are asked of the core's own account
//! card (card 2), the grants this device signs are answered from what the web
//! read of the device and the strings it signed — and the answer is the web's,
//! byte for byte. The node keys' signatures are checked by the core itself.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-node-grants.json", env!("CARGO_MANIFEST_DIR"));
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
        "chain" => {
            let mut q = named(&["sender", "identity", "account", "cert", "payload", "sig"], &a);
            q.insert("q".into(), json!("chain"));
            q.insert("stored".into(), json!(true));
            account.query(Card::Account, json!({ "cert": q })).unwrap()
        }
        "retired" => {
            let mut q = named(&["record"], &a);
            q.insert("q".into(), json!("retiredRecord"));
            account.query(Card::Account, json!({ "founder": q })).unwrap()
        }
        "signer" => c["device"]["signer"].clone(),
        "sibling" => c["device"]["sibling"].clone(),
        "cert" => c["device"]["cert"].clone(),
        "sign" => {
            let canonical = parsed(&a[0]);
            c["signed"].as_array().unwrap().iter().find(|s| s[0] == canonical).unwrap_or_else(|| panic!("{name}: the web never signed {canonical}"))[1].clone()
        }
        f => panic!("{name}: unknown need {f}"),
    }
}

/// One case through the core's `roles` part; the answer as the web wrote it.
pub fn replay(account: &AppModel, c: &Value) -> Value {
    let name = c["name"].as_str().unwrap();
    let fun = c["fn"].as_str().unwrap();
    let now = c["now"].as_f64().unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now as i64) });
    let mut args: Map<String, Value> = c["args"].as_object().unwrap().clone();
    // The adapter hands a `Set` over as its list; the writer wrote it so already.
    if fun == "nodeGrantsToSign" && !args.contains_key("retired") {
        args.insert("retired".into(), json!("[]"));
    }
    let mut answers = Map::new();
    let mut rounds = 0;
    let out = loop {
        rounds += 1;
        assert!(rounds < 100, "{name}: still asking");
        let mut q = args.clone();
        q.insert("q".into(), json!(fun));
        q.insert("clock".into(), json!(now.to_string()));
        q.insert("answers".into(), Value::Object(answers.clone()));
        match m.query(Card::House, json!({ "roles": q })) {
            Ok(v) if v.get("need").is_some() => {
                for n in v["need"].as_array().unwrap() {
                    let k = n["key"].as_str().unwrap().to_string();
                    assert!(!answers.contains_key(&k), "{name}: asked twice: {k}");
                    answers.insert(k, answer(account, c, n));
                }
            }
            other => break other,
        }
    };
    match out {
        Ok(Value::String(t)) => Value::String(t),
        Ok(Value::Null) => Value::Null,
        Ok(other) => panic!("{name}: answer {other}"),
        Err(CoreError::Refused("people-type-error")) => json!("throws TypeError"),
        Err(e) => panic!("{name}: {e:?}"),
    }
}

#[test]
fn house_node_grants_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 200, "house-node-grants.json: {} cases", cases.len());
    let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let mut wrong = Vec::new();
    for c in cases {
        let got = replay(&account, c);
        if got != c["ret"] {
            wrong.push(format!("{}: got {} want {}", c["name"].as_str().unwrap(), got, c["ret"]));
        }
    }
    assert!(wrong.is_empty(), "{} of {} cases differ:\n{}", wrong.len(), cases.len(), wrong.join("\n"));
}
