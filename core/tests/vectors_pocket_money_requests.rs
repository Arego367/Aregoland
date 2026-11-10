//! Card 11's pocket money requests and queue per line (cover 4456, piece
//! 4456t) against the web app's vectors (pocket-money-requests.json; writer
//! `scripts/native-shared/vectors/pocket-money-requests.ts`, written before
//! `pocket-money.ts` asked the core): every step through the part
//! `pocketMoney` as the adapter asks it — the child's ids, the time and the
//! id the web drew as handed in, `Date.parse` from the step's table,
//! `localeCompare` by UTF-16 order —, the same answers, the same TypeErrors
//! and the same bytes in the requests and both lines.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{families, keys, LocalKey};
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

/// A list as JSON text, parsed, without the pot's own mark of each entry (`_receipt.order`).
fn unmarked(t: &str) -> Value {
    let mut v: Value = serde_json::from_str(t).unwrap();
    if let Some(a) = v.as_array_mut() {
        for e in a {
            if let Some(r) = e.get_mut("_receipt").and_then(Value::as_object_mut) {
                r.remove("order");
            }
        }
    }
    v
}

#[test]
fn the_pocket_money_requests_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/pocket-money-requests.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 90, "too few steps");
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut m = AppModel::new(cx);
    let stores: [(&str, LocalKey); 1] = [("requests", keys::AREGOLAND_POCKET_MONEY_REQUESTS)];
    let mut threw = 0;
    for (i, step) in steps.iter().enumerate() {
        let op = step["op"].as_str().unwrap();
        let at = format!("pocket money requests step {i} {op} {}", step["label"]);
        now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
        let call = |m: &mut AppModel, act: bool, mut q: Value| -> Result<Value, String> {
            let mut ans = Map::new();
            loop {
                q["answers"] = Value::Object(ans.clone());
                let w = json!({ "pocketMoney": q.clone() });
                let out = if act { m.act(Card::Circle, w) } else { m.query(Card::Circle, w) }.map_err(|e| e.to_string())?;
                let Some(need) = out.get("need").and_then(Value::as_array) else { return Ok(out) };
                for nd in need {
                    ans.insert(nd["key"].as_str().unwrap().into(), answer(nd, step, &at));
                }
            }
        };
        let got: Result<Value, String> = match op {
            "raw" => {
                let key = match step["key"].as_str().unwrap() {
                    "aregoland_linked_children" => keys::AREGOLAND_LINKED_CHILDREN,
                    other => stores.iter().find(|(_, k)| k.name() == other).map(|(_, k)| k.clone()).unwrap_or_else(|| panic!("{at}: no key {other}")),
                };
                match step["value"].as_str() {
                    Some(v) => store.put(&key, v.as_bytes()).unwrap(),
                    None => store.remove(&key).unwrap(),
                }
                Ok(Value::Null)
            }
            "clock" => Ok(Value::Null),
            "requests" => call(&mut m, false, json!({ "q": "requests", "child": step["child"], "aliases": step["aliases"] })).map(|o| text(&o)),
            // 4350d: the queue lies in the travelling pot — the web hands the
            // line's list in (`queue`) and lays the list the core answers (`wrote`).
            "pending" => call(&mut m, false, json!({ "q": "pending", "queue": step["queue"] })).map(|o| text(&o)),
            "request" => call(&mut m, true, json!({ "op": "request", "args": step["args"], "at": step["at"] })).map(|o| text(&o["request"])),
            "resolve" => call(&mut m, true, json!({ "op": "resolve", "id": step["id"], "status": step["status"], "by": step["by"], "at": step["at"] })).map(|o| text(&o["request"])),
            "resolveFirst" => {
                // The web read the child's requests and resolved its wish: the id from its answer.
                let id = step["ret"]["id"].clone();
                call(&mut m, true, json!({ "op": "resolve", "id": id, "status": step["status"], "by": step["by"], "at": step["at"] })).map(|o| text(&o["request"]))
            }
            "requestIn" => call(&mut m, true, json!({ "op": "requestIn", "raw": step["raw"] })).map(|o| o["applied"].clone()),
            "requestPeer" => call(&mut m, true, json!({ "op": "requestPeer", "raw": step["raw"], "child": step["child"] })).map(|o| o["applied"].clone()),
            "pendingAdd" => call(&mut m, false, json!({ "q": "pendingParked", "queue": step["queue"], "item": step["stamped"] })).map(|o| match o["queue"].as_str() {
                None => json!(false),
                Some(q) => {
                    assert_eq!(unmarked(q), unmarked(step["wrote"].as_str().unwrap()), "{at}: the list laid");
                    json!(true)
                }
            }),
            "pendingRemove" => call(&mut m, false, json!({ "q": "pendingWithout", "queue": step["queue"], "item": step["item"] })).map(|o| {
                assert_eq!(unmarked(o["queue"].as_str().unwrap()), unmarked(step["wrote"].as_str().unwrap()), "{at}: the list laid");
                json!(true)
            }),
            // The web's own writer: it lays the list as given.
            "pendingWrite" => Ok(json!(true)),
            other => panic!("{at}: unknown op {other}"),
        };
        match (&step["error"], got) {
            (Value::Null, Ok(ret)) => assert_eq!(ret, step["ret"], "{at}: answer"),
            (Value::Null, Err(e)) => panic!("{at}: the core refused: {e}"),
            (e, Ok(ret)) => panic!("{at}: the web {e}, the core answered {ret}"),
            (e, Err(c)) => {
                assert_eq!(e, "threw TypeError", "{at}");
                assert!(c.contains("type-error"), "{at}: the core refused with {c}");
                threw += 1;
            }
        }
        for (name, k) in &stores {
            assert_eq!(store.get(k).unwrap().map_or(Value::Null, |b| json!(String::from_utf8(b).unwrap())), step["stores"][*name], "{at}: store {name}");
        }
    }
    let expected = steps.iter().filter(|s| !s["error"].is_null()).count();
    assert!(threw == expected && threw >= 4, "the TypeErrors were not all replayed");
}
