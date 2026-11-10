//! Card 11's pocket money configs (cover 4456, piece 4456r) against the web
//! app's vectors (pocket-money-config.json; writer
//! `scripts/native-shared/vectors/pocket-money-config.ts`, written before
//! `pocket-money.ts` asked the core): every step through the part
//! `pocketMoney` as the adapter asks it — the child's ids, today and the time
//! as the web handed them in, `Date.parse` from the step's table,
//! `localeCompare` by UTF-16 order (the inputs are date texts) —, the same
//! answers and the same bytes in the three stores.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn text(v: &Value) -> Value {
    v.as_str().map_or(v.clone(), |t| serde_json::from_str(t).unwrap())
}

fn answer(n: &Value, step: &Value, at: &str) -> Value {
    let args: Vec<Value> = n["args"].as_array().unwrap().iter().map(|a| serde_json::from_str(a.as_str().unwrap()).unwrap()).collect();
    match n["fn"].as_str().unwrap() {
        "dateParse" => step["dateParse"].get(args[0].as_str().unwrap()).cloned().unwrap_or_else(|| panic!("{at}: the web never parsed {}", args[0])),
        "collate" => {
            let texts: Vec<String> = serde_json::from_value(args[0].clone()).unwrap();
            let mut sorted = texts.clone();
            sorted.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
            sorted.dedup();
            json!(texts.iter().map(|t| sorted.iter().position(|s| s == t).unwrap()).collect::<Vec<_>>())
        }
        other => panic!("{at}: asked {other}"),
    }
}

#[test]
fn the_pocket_money_configs_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/pocket-money-config.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 50, "too few steps");
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut m = AppModel::new(cx);
    let stores: [(&str, LocalKey); 3] = [("config", keys::AREGOLAND_POCKET_MONEY_CONFIG), ("ledger", keys::AREGOLAND_POCKET_MONEY_LEDGER), ("requests", keys::AREGOLAND_POCKET_MONEY_REQUESTS)];
    for (i, step) in steps.iter().enumerate() {
        let op = step["op"].as_str().unwrap();
        let at = format!("pocket money config step {i} {op} {}", step["label"]);
        let t = step["now"].as_i64().unwrap();
        now.store(t, Ordering::SeqCst);
        let call = |m: &mut AppModel, act: bool, mut q: Value| -> Value {
            let mut ans = Map::new();
            loop {
                q["answers"] = Value::Object(ans.clone());
                let w = json!({ "pocketMoney": q.clone() });
                let out = if act { m.act(Card::Circle, w) } else { m.query(Card::Circle, w) }.unwrap_or_else(|e| panic!("{at}: {e}"));
                let Some(need) = out.get("need").and_then(Value::as_array) else { return out };
                for nd in need {
                    ans.insert(nd["key"].as_str().unwrap().into(), answer(nd, step, &at));
                }
            }
        };
        let ret: Value = match op {
            "raw" => {
                let key = match step["key"].as_str().unwrap() {
                    "aregoland_linked_children" => keys::AREGOLAND_LINKED_CHILDREN,
                    other => stores.iter().find(|(_, k)| k.name() == other).map(|(_, k)| k.clone()).unwrap_or_else(|| panic!("{at}: no key {other}")),
                };
                match step["value"].as_str() {
                    Some(v) => store.put(&key, v.as_bytes()).unwrap(),
                    None => store.remove(&key).unwrap(),
                }
                Value::Null
            }
            "clock" => Value::Null,
            "configs" => text(&call(&mut m, false, json!({ "q": "configs" }))),
            "config" => text(&call(&mut m, false, json!({ "q": "config", "child": step["child"], "aliases": step["aliases"] }))),
            "set" => text(&call(&mut m, true, json!({ "op": "set", "args": step["args"], "aliases": step["aliases"], "today": step["today"], "at": step["at"] }))["config"]),
            "lift" => text(&call(&mut m, true, json!({ "op": "lift", "child": step["child"], "aliases": step["aliases"] }))["config"]),
            "incoming" => call(&mut m, true, json!({ "op": "incoming", "raw": step["raw"], "now": t }))["taken"].clone(),
            "unassigned" => call(&mut m, false, json!({ "q": "unassigned", "known": step["known"] })),
            other => panic!("{at}: unknown op {other}"),
        };
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        assert_eq!(ret, step["ret"], "{at}: answer");
        for (name, k) in &stores {
            assert_eq!(store.get(k).unwrap().map_or(Value::Null, |b| json!(String::from_utf8(b).unwrap())), step["stores"][*name], "{at}: store {name}");
        }
    }
}
