//! House chat and calls, slice a, against the web app's vectors
//! (house-call-ring.json, 4014a; writer
//! `scripts/native-shared/vectors/house-call-ring.ts`, written before the web
//! ran them on the core). Every case is one function with its arguments; the
//! core must give the same answer, or throw where the web threw. What other
//! cards answer comes from the case's `facts` tables (a pair not listed is
//! `false`; `unknown` is „not in `known`"). `ringGiveUp` is one ring driven
//! event by event, here through `ringGiveUpStep`. `guestLine` drives the web
//! module's own memory and is checked by writing the file again.

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};
use std::sync::Arc;

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-call-ring.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn listed(table: Option<&Value>, args: &[Value]) -> bool {
    let want = if args.len() == 1 { args[0].clone() } else { Value::Array(args.to_vec()) };
    table.and_then(Value::as_array).is_some_and(|t| t.contains(&want))
}

/// The answer of another card to `fn(args)`, from the case's tables.
fn answer(facts: &Value, f: &str, args: &[Value]) -> bool {
    let t = |k: &str| facts.get(k);
    match f {
        "blocked" => listed(t("blocked"), args),
        "removed" => listed(t("removed"), args),
        "ended" => listed(t("ended"), args),
        "unknown" => !listed(t("known"), args),
        "accountProven" => listed(t("proven"), args),
        "further" => listed(t("further"), args),
        "mayCarry" => listed(t("mayCarry"), args),
        other => panic!("asked {other}"),
    }
}

/// One query, asked again with the answers until nothing is missing.
fn ask(m: &AppModel, op: &str, args: &Map<String, Value>, facts: &Value) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..50 {
        let mut q = Map::new();
        q.insert("q".into(), json!(op));
        q.insert("clock".into(), json!("0"));
        q.insert("answers".into(), Value::Object(answers.clone()));
        for (k, v) in args {
            q.insert(k.clone(), v.clone());
        }
        let out = m.query(Card::House, json!({ "roles": q }))?;
        let Some(need) = out.get("need").and_then(Value::as_array) else { return Ok(out) };
        for n in need {
            let parsed: Vec<Value> = n["args"].as_array().unwrap().iter().map(|a| match a {
                Value::String(t) => serde_json::from_str(t).unwrap(),
                _ => Value::Null,
            }).collect();
            answers.insert(n["key"].as_str().unwrap().into(), json!(answer(facts, n["fn"].as_str().unwrap(), &parsed)));
        }
    }
    panic!("{op}: still asking after 50 rounds");
}

fn ret(r: Result<Value, CoreError>, i: usize, f: &Value) -> Value {
    match r {
        Ok(Value::String(t)) => Value::String(t),
        Ok(Value::Null) => Value::Null,
        Ok(other) => panic!("case {i} ({f}): {other}"),
        Err(CoreError::Refused("people-type-error")) => json!("throws TypeError"),
        Err(e) => panic!("case {i} ({f}): {e}"),
    }
}

/// `ringGiveUp`: the events one by one, what fired after each.
fn give_up(m: &AppModel, args: &Map<String, Value>) -> Value {
    let p = |k: &str| -> Value { serde_json::from_str(args[k].as_str().unwrap()).unwrap() };
    let (targets, events, push) = (p("targets"), p("events"), p("push"));
    let mut state = Value::Null;
    let mut out = Vec::new();
    for e in events.as_array().unwrap() {
        let mut a = Map::new();
        if !state.is_null() {
            a.insert("state".into(), json!(state.to_string()));
        }
        a.insert("targets".into(), json!(targets.to_string()));
        a.insert("event".into(), json!(e[0].to_string()));
        if let Some(sec) = e.get(1) {
            a.insert("security".into(), json!(sec.to_string()));
        }
        let got = ask(m, "ringGiveUpStep", &a, &json!({})).unwrap();
        let got: Value = serde_json::from_str(got.as_str().unwrap()).unwrap();
        state = got["state"].clone();
        out.push(match got["fire"].as_str() {
            Some("pushOnly") if push != json!(true) => json!([]),
            Some(f) => json!([f]),
            None => json!([]),
        });
    }
    Value::String(Value::Array(out).to_string())
}

#[test]
fn house_call_ring_vectors() {
    let cx = Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    let m = AppModel::new(cx);
    let doc = doc();
    let cases = doc["cases"].as_array().unwrap();
    let mut run = 0;
    for (i, c) in cases.iter().enumerate() {
        let args = c["args"].as_object().unwrap();
        let got = match c["fn"].as_str().unwrap() {
            "guestLine" => continue,
            "ringGiveUp" => give_up(&m, args),
            f => ret(ask(&m, f, args, c.get("facts").unwrap_or(&json!({}))), i, &c["fn"]),
        };
        assert_eq!(got, c["ret"], "house-call-ring case {i} ({} {})", c["fn"], Value::Object(args.clone()));
        run += 1;
    }
    assert!(run >= 3000, "{run} cases");
}
