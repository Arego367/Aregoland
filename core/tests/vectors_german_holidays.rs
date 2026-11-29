//! Card 11's German public holidays against the web app's vectors
//! (`german-holidays.json`, 4460d; writer
//! `scripts/native-shared/vectors/german-holidays.ts`, written before
//! `german-holidays.ts` ran on the core). Every step replays as the adapter
//! asks part `groupTimetable`: its arguments as `JSON.stringify` sends them
//! (`undefined` left out, NaN and ±Infinity as `null`), the answer as the
//! value the web gave (the text a value compares as, member order included).

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

pub fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    AppModel::new(cx)
}

pub fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::Circle, json!({ "groupTimetable": q })).unwrap()
}

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/german-holidays.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// A step argument as `JSON.stringify` would send it: `None` for `undefined`.
fn sent(st: &Value, k: &str) -> Option<Value> {
    let v: Value = serde_json::from_str(st.get(k)?.as_str()?).unwrap();
    match &v {
        Value::Object(o) if o.len() == 1 && o.contains_key("\u{0}u") => None,
        Value::Object(o) if o.len() == 1 && o.contains_key("\u{0}n") => Some(Value::Null),
        _ => Some(v),
    }
}

pub fn replay() -> usize {
    let d = doc();
    let m = model();
    let mut n = 0;
    for sc in d["scenarios"].as_array().unwrap() {
        for st in sc["steps"].as_array().unwrap() {
            let op = st["op"].as_str().unwrap();
            let mut q = Map::new();
            q.insert("q".into(), json!(op));
            for k in ["state", "year"] {
                if let Some(v) = sent(st, k) {
                    q.insert(k.into(), v);
                }
            }
            let mut got = ask(&m, Value::Object(q));
            if op == "easter" {
                // The adapter writes `[month, day]` as `{month, day}`.
                got = json!({ "month": got[0], "day": got[1] });
            }
            let want: Value = serde_json::from_str(st["ret"].as_str().unwrap()).unwrap();
            assert_eq!(got, want, "{} · {op}: {}", sc["name"], st);
            n += 1;
        }
    }
    n
}

#[test]
fn german_holidays_vectors() {
    assert!(replay() >= 600);
}
