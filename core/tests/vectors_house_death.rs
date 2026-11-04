//! Card 6's house death against the web app's vectors (house-death.json,
//! 4011e; writer `scripts/native-shared/vectors/house-death.ts`, written
//! before the web ran it on the core). Each case seeds the houses and the
//! death book as the web held them and runs its one op the way the adapter
//! calls it — a writer's every round as an action, its answer `{ret, saved,
//! died}` turned into the web's answer and its two events. The signing path is
//! answered from what the case recorded (`device`, `signed`), card 2's chain
//! from the core's own account card. The answer, the death events and the book
//! after are the web's, byte for byte.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const BOOK: &str = "aregoland_space_deaths";
const WRITERS: [&str; 8] = [
    "recordSpaceDeath", "markDeathForwarded", "setDeathPending", "clearDeathPending", "setPurgePending", "clearPurgePending",
    "rememberClosedSpace", "hideClosingSpace",
];
const CHANGED: &str = "aregoland-space-deaths-changed";
const DIED: &str = "aregoland-space-died";

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-death.json", env!("CARGO_MANIFEST_DIR"));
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
        "signer" => c["device"]["signer"].clone(),
        "sibling" => c["device"]["sibling"].clone(),
        "cert" => c["device"]["cert"].clone(),
        "hausDeviceId" => parsed(&c["device"]["hausDeviceId"]),
        "sign" => {
            let canonical = parsed(&a[0]);
            c["signed"].as_array().unwrap().iter().find(|s| s[0] == canonical).unwrap_or_else(|| panic!("{name}: the web never signed {canonical}"))[1].clone()
        }
        "chain" => {
            let mut q = named(&["sender", "identity", "account", "cert", "payload", "sig"], &a);
            q.insert("q".into(), json!("chain"));
            q.insert("stored".into(), json!(true));
            account.query(Card::Account, json!({ "cert": q })).unwrap()
        }
        "dateParse" => parse_iso(parsed(&a[0]).as_str().unwrap()).map_or(Value::Null, |ms| json!(ms as f64)),
        f => panic!("{name}: unknown need {f}"),
    }
}

#[test]
fn house_death_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 106, "house-death.json: {} cases", cases.len());
    let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let fun = c["fn"].as_str().unwrap();
        let now = c["now"].as_f64().unwrap() as i64;
        let store = Arc::new(MemoryStore::default());
        for (k, v) in c["seed"].as_object().unwrap() {
            if let Some(t) = v.as_str() {
                store.put(&LocalKey::known(k).unwrap(), t.as_bytes()).unwrap();
            }
        }
        let mut m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now) });
        let args = c["args"].as_object().unwrap().clone();
        let write = WRITERS.contains(&fun);
        let mut answers = Map::new();
        let out = loop {
            let mut q = args.clone();
            q.insert(if write { "op" } else { "q" }.into(), json!(fun));
            q.insert("clock".into(), json!(now.to_string()));
            q.insert("answers".into(), Value::Object(answers.clone()));
            let done = if write { m.act(Card::House, json!({ "roles": q })) } else { m.query(Card::House, json!({ "roles": q })) };
            match done {
                Ok(v) if v.get("need").is_some() && v.is_object() => {
                    for n in v["need"].as_array().unwrap() {
                        answers.insert(n["key"].as_str().unwrap().to_string(), answer(&account, c, n));
                    }
                }
                other => break other,
            }
        };
        let (got, events) = match out {
            Ok(Value::String(t)) if write => {
                let w: Value = serde_json::from_str(&t).unwrap();
                let mut ev = Vec::new();
                if w["saved"] == json!(true) {
                    ev.push(json!(CHANGED));
                }
                if w["died"] == json!(true) {
                    ev.push(json!(DIED));
                }
                (if w["ret"].is_null() { Value::Null } else { json!(w["ret"].to_string()) }, ev)
            }
            Ok(Value::String(t)) => (Value::String(t), Vec::new()),
            Ok(Value::Null) => (Value::Null, Vec::new()),
            Ok(other) => panic!("{name}: answer {other}"),
            Err(CoreError::Refused("people-type-error")) => (json!("throws TypeError"), Vec::new()),
            Err(e) => panic!("{name}: {e:?}"),
        };
        assert_eq!(got, c["ret"], "{name}");
        let web: Vec<Value> = c["events"].as_array().unwrap().iter().filter(|e| *e == CHANGED || *e == DIED).cloned().collect();
        assert_eq!(events, web, "{name}: events");
        let book = store.get(&LocalKey::known(BOOK).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap());
        assert_eq!(book.map(Value::String).unwrap_or(Value::Null), c["book"], "{name}: book after");
    }
}
