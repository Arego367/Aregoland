//! The circle's group event fan-out and the attachment ids, slice e,
//! against the web app's vectors (house-group-fanout.json, 4014e; writer
//! `scripts/native-shared/vectors/house-group-fanout.ts`, written before the
//! web ran them on the core). Every case is one function with its arguments;
//! whom my name may reach comes from the case's `facts.mayCarry`.

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};
use std::sync::Arc;

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-group-fanout.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, op: &str, args: &Map<String, Value>, facts: &Value) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..20 {
        let mut q = args.clone();
        q.insert("q".into(), json!(op));
        q.insert("clock".into(), json!("0"));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let out = m.query(Card::House, json!({ "roles": q }))?;
        let Some(need) = out.get("need").and_then(Value::as_array) else { return Ok(out) };
        for n in need {
            assert_eq!(n["fn"], "mayCarry", "{op} asks {}", n["fn"]);
            let id: Value = serde_json::from_str(n["args"][0].as_str().unwrap_or("null")).unwrap();
            let yes = facts["mayCarry"].as_array().is_some_and(|l| l.contains(&id));
            answers.insert(n["key"].as_str().unwrap().into(), json!(yes));
        }
    }
    panic!("{op}: still asking");
}

#[test]
fn house_group_fanout_vectors() {
    let cx = Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    let m = AppModel::new(cx);
    let doc = doc();
    let cases = doc["cases"].as_array().unwrap();
    for (i, c) in cases.iter().enumerate() {
        let f = c["fn"].as_str().unwrap();
        let got = match ask(&m, f, c["args"].as_object().unwrap(), c.get("facts").unwrap_or(&json!({}))) {
            Ok(Value::String(t)) => Value::String(t),
            Ok(Value::Null) => Value::Null,
            Ok(other) => panic!("case {i} ({f}): {other}"),
            Err(CoreError::Refused("people-type-error")) => json!("throws TypeError"),
            Err(e) => panic!("case {i} ({f}): {e}"),
        };
        assert_eq!(got, c["ret"], "house-group-fanout case {i} ({f} {})", Value::Object(c["args"].as_object().unwrap().clone()));
    }
    assert!(cases.len() >= 400, "{} cases", cases.len());
}
