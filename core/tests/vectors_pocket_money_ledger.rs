//! Card 11's pocket money ledger (cover 4456, piece 4456s) against the web
//! app's vectors (pocket-money-ledger.json; writer
//! `scripts/native-shared/vectors/pocket-money-ledger.ts`, written before
//! `pocket-money.ts` asked the core): every step through the part
//! `pocketMoney` as the adapter asks it — the child's ids, today, the time
//! and the id the web drew as handed in, `Date.parse` from the step's table,
//! `localeCompare` by UTF-16 order —, the same answers and the same bytes in
//! the ledger and the configs. The requests are still the web's (piece t):
//! their store is laid as the web left it after paying out.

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
        "rid" => step.get("drawn").cloned().unwrap_or(json!("drawn-and-dropped")),
        other => panic!("{at}: asked {other}"),
    }
}

#[test]
fn the_pocket_money_ledger_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/pocket-money-ledger.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 70, "too few steps");
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut m = AppModel::new(cx);
    let stores: [(&str, LocalKey); 3] = [("config", keys::AREGOLAND_POCKET_MONEY_CONFIG), ("ledger", keys::AREGOLAND_POCKET_MONEY_LEDGER), ("requests", keys::AREGOLAND_POCKET_MONEY_REQUESTS)];
    for (i, step) in steps.iter().enumerate() {
        let op = step["op"].as_str().unwrap();
        let at = format!("pocket money ledger step {i} {op} {}", step["label"]);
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
        let read = |q: &str| json!({ "q": q, "child": step["child"], "aliases": step["aliases"], "today": "2026-11-10" });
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
            "ledger" | "rows" => text(&call(&mut m, false, read(op))),
            "balance" => call(&mut m, false, read("balance")),
            "entry" => call(&mut m, true, json!({ "op": "entry", "raw": step["raw"] }))["applied"].clone(),
            "peer" => call(&mut m, true, json!({ "op": "peer", "raw": step["raw"], "child": step["child"] }))["applied"].clone(),
            "expense" => text(&call(&mut m, true, json!({ "op": "expense", "args": step["args"], "today": step["today"], "at": step["at"] }))["entry"]),
            "correction" => text(&call(&mut m, true, json!({ "op": "correction", "args": step["args"], "aliases": step["aliases"], "today": step["today"], "at": step["at"] }))["entry"]),
            "paid" => {
                let out = call(&mut m, true, json!({ "op": "paid", "request": step["request"], "by": step["by"], "today": step["today"], "at": step["at"] }));
                // Resolving the request is the web's (piece t): its store as the web left it.
                match step["stores"]["requests"].as_str() {
                    Some(v) => store.put(&keys::AREGOLAND_POCKET_MONEY_REQUESTS, v.as_bytes()).unwrap(),
                    None => store.remove(&keys::AREGOLAND_POCKET_MONEY_REQUESTS).unwrap(),
                }
                if !out["earlier"].is_null() {
                    let earlier = text(&out["earlier"]);
                    assert!(step["ret"].is_null() || step["ret"] == earlier, "{at}: the earlier payout");
                    step["ret"].clone()
                } else {
                    text(&out["entry"])
                }
            }
            "confirm" => text(&call(&mut m, true, json!({ "op": "confirm", "id": step["id"], "at": step["at"] }))["entry"]),
            other => panic!("{at}: unknown op {other}"),
        };
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        assert_eq!(ret, step["ret"], "{at}: answer");
        for (name, k) in &stores {
            assert_eq!(store.get(k).unwrap().map_or(Value::Null, |b| json!(String::from_utf8(b).unwrap())), step["stores"][*name], "{at}: store {name}");
        }
    }
}
