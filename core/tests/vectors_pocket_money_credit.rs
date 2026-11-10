//! Card 11's credit questions (cover 4456, piece 4456h) against the web app's
//! vectors (pocket-money-credit.json; writer
//! `scripts/native-shared/vectors/pocket-money-credit.ts`, written before
//! `pocket-money.ts` asked the core): every step through the JSON face of the
//! part `credit` as the adapter asks it — each argument as the JSON text the
//! web sent, `Date.parse` answered from the step's table, `localeCompare` of
//! the dates by UTF-16 order (the inputs are date texts), the caller's ids
//! put where the core marks them —, the same answers, and a throw where the
//! web threw.

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};
use std::sync::Arc;

const ID_FOR: &str = "\u{0}idFor";

fn text(v: &Value) -> Value {
    v.as_str().map_or(v.clone(), |t| serde_json::from_str(t).unwrap())
}

#[test]
fn the_credit_rules_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/pocket-money-credit.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 50, "too few steps");
    let now = v["now"].as_i64().unwrap();
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(now) };
    let m = AppModel::new(cx);
    for (i, step) in steps.iter().enumerate() {
        let op = step["op"].as_str().unwrap();
        let at = format!("credit step {i} {op} {}", step["label"]);
        let args = step["args"].as_object().unwrap();
        let mut q = json!({ "q": op });
        for (k, t) in args {
            if !t.is_null() && k != "child" || (op == "creditId" && !t.is_null()) {
                q[k] = t.clone();
            }
        }
        if op == "mergeIncoming" {
            q["now"] = json!(now.to_string());
        }
        let mut answers = Map::new();
        let out = loop {
            q["answers"] = Value::Object(answers.clone());
            let out = m.query(Card::Circle, json!({ "credit": q.clone() }));
            let Ok(out) = out else { break out };
            let Some(need) = out.get("need").and_then(Value::as_array) else { break Ok(out) };
            for n in need {
                let args: Vec<Value> = n["args"].as_array().unwrap().iter().map(|a| serde_json::from_str(a.as_str().unwrap()).unwrap()).collect();
                let key = n["key"].as_str().unwrap().to_string();
                let ans = match n["fn"].as_str().unwrap() {
                    "dateParse" => step["dateParse"].get(args[0].as_str().unwrap()).cloned().unwrap_or_else(|| panic!("{at}: the web never parsed {}", args[0])),
                    "collate" => {
                        let texts: Vec<String> = serde_json::from_value(args[0].clone()).unwrap();
                        let mut sorted = texts.clone();
                        sorted.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
                        sorted.dedup();
                        json!(texts.iter().map(|t| sorted.iter().position(|s| s == t).unwrap()).collect::<Vec<_>>())
                    }
                    other => panic!("{at}: asked {other}"),
                };
                answers.insert(key, ans);
            }
        };
        let ret = match (out, step["error"].as_str()) {
            (Err(e), Some(_)) => {
                assert!(e.to_string().contains("TypeError") || e.to_string().contains("type-error"), "{at}: threw {e}");
                continue;
            }
            (Err(e), None) => panic!("{at}: the core threw {e}"),
            (Ok(_), Some(w)) => panic!("{at}: the web {w}, the core did not"),
            (Ok(o), None) => o,
        };
        let got = match op {
            "scheduled" => {
                let child = text(&args["child"]);
                let mut list = text(&ret);
                for c in list.as_array_mut().unwrap() {
                    if c["id"] == json!(ID_FOR) {
                        c["id"] = json!(format!("pm-{}-{}", child.as_str().unwrap(), c["date"].as_str().unwrap()));
                    }
                }
                list
            }
            "close" => json!({ "history": text(&ret["history"]), "carried": text(&ret["carried"]) }),
            "validHistory" | "calendarDate" | "creditId" => ret,
            _ => text(&ret),
        };
        assert_eq!(got, step["ret"], "{at}: answer");
    }
}
