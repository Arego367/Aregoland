//! The account card's family round part (cover 4456, piece 4456e) against
//! the web app's vectors (family-round.json; writer
//! `scripts/native-shared/vectors/family-round.ts`, written before the web ran
//! them on the core): every step through card 2's JSON face as
//! `family-round.ts` calls it — the child's ids from the part `childAliases`,
//! the web's child flag, its `Date.parse` answers as it gave them —, the same
//! answers and the same bytes in the rounds and the queues.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{families, keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::transport::delivery::json::iso;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn call(&mut self, act: bool, v: Value) -> Result<Value, String> {
        let w = json!({ "familyRound": v });
        let out = if act { self.m.act(Card::Account, w) } else { self.m.query(Card::Account, w) };
        out.map_err(|e| e.to_string())
    }
    /// The `{need}` loop, answered from the step's `Date.parse` table.
    fn asking(&mut self, mut v: Value, parse: &Value, at: &str) -> Value {
        let mut answers = Map::new();
        loop {
            v["answers"] = Value::Object(answers.clone());
            let out = self.call(true, v.clone()).unwrap_or_else(|e| panic!("{at}: {e}"));
            let Some(need) = out.get("need").and_then(Value::as_array) else { return out };
            for n in need {
                let text: String = serde_json::from_str(n["args"][0].as_str().unwrap()).unwrap();
                let ms = parse.get(&text).unwrap_or_else(|| panic!("{at}: the web never parsed {text}")).clone();
                answers.insert(n["key"].as_str().unwrap().to_string(), ms);
            }
        }
    }
    fn get(&self, k: &LocalKey) -> Value {
        self.store.get(k).unwrap().map_or(Value::Null, |b| json!(String::from_utf8(b).unwrap()))
    }
}

fn text(v: Value) -> Value {
    v.as_str().map_or(v.clone(), |t| serde_json::from_str(t).unwrap())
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
fn the_family_round_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/family-round.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 80, "too few steps");
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut r = Rig { m: AppModel::new(cx), store };
    for (i, step) in steps.iter().enumerate() {
        let at = format!("family round step {i} {} {}", step["op"], step["label"]);
        let t = step["now"].as_i64().unwrap();
        now.store(t, Ordering::SeqCst);
        let s = |k: &str| step[k].as_str().unwrap().to_string();
        let res: Result<Value, String> = match step["op"].as_str().unwrap() {
            "raw" => {
                let k = s("key");
                let key = match k.as_str() {
                    "aregoland_identity" => keys::AREGOLAND_IDENTITY,
                    "aregoland_linked_children" => keys::AREGOLAND_LINKED_CHILDREN,
                    "aregoland_family_round" => keys::AREGOLAND_FAMILY_ROUND,
                    other => panic!("{at}: no key {other}"),
                };
                match step["value"].as_str() {
                    Some(text) => r.store.put(&key, text.as_bytes()).unwrap(),
                    None => r.store.remove(&key).unwrap(),
                }
                Ok(Value::Null)
            }
            "clock" => Ok(Value::Null),
            "round" => r.call(false, json!({ "q": "round", "child": s("child") })).map(text),
            "exact" => r.call(false, json!({ "q": "exact", "child": s("child") })).map(text),
            "own" => r.call(false, json!({ "q": "own", "me": s("me"), "child": step["isChild"], "at": iso(t) })).map(text),
            "incoming" => Ok(r.asking(json!({ "op": "incoming", "round": step["round"] }), &step["dateParse"], &at)["taken"].clone()),
            "pot" => {
                r.asking(json!({ "op": "potUpsert", "round": step["round"] }), &step["dateParse"], &at);
                Ok(Value::Null)
            }
            // 4350e: the queue lies in the travelling pot — the web hands the
            // line's list in (`queue`) and lays the list the core answers (`wrote`).
            "all" => r.call(false, json!({ "q": "pending", "queue": "[]" })).map(|t| json!(text(t).as_array().unwrap().len())),
            "pendingWrite" => Ok(json!(true)),
            "addMany" => {
                let mut q = s("queue");
                let stamps: Vec<Value> = serde_json::from_str(&s("stamped")).unwrap();
                let mut out = Vec::new();
                for st in stamps {
                    let o = r.call(false, json!({ "q": "pendingParked", "queue": q, "round": st.to_string() })).unwrap();
                    q = o["queue"].as_str().unwrap().to_string();
                    out.push(json!(true));
                }
                assert_eq!(unmarked(&q), unmarked(&s("wrote")), "{at}: the list laid");
                Ok(Value::Array(out))
            }
            "addPending" => r.call(false, json!({ "q": "pendingParked", "queue": step["queue"], "round": step["stamped"] })).map(|o| {
                assert_eq!(unmarked(o["queue"].as_str().unwrap()), unmarked(&s("wrote")), "{at}: the list laid");
                json!(true)
            }),
            "removePending" => r.call(false, json!({ "q": "pendingWithout", "queue": step["queue"], "round": step["round"] })).map(|o| {
                assert_eq!(unmarked(o["queue"].as_str().unwrap()), unmarked(&s("wrote")), "{at}: the list laid");
                json!(true)
            }),
            "pending" => r.call(false, json!({ "q": "pending", "queue": step["queue"] })).map(text),
            other => panic!("{at}: unknown op {other}"),
        };
        match (&res, step["error"].as_str()) {
            (Err(e), Some(_)) => assert!(e.contains("TypeError"), "{at}: threw {e}"),
            (Err(e), None) => panic!("{at}: the core threw {e}, the web did not"),
            (Ok(_), Some(w)) => panic!("{at}: the web {w}, the core did not"),
            (Ok(ret), None) => assert_eq!(ret, &step["ret"], "{at}: answer"),
        }
        assert_eq!(r.get(&keys::AREGOLAND_FAMILY_ROUND), step["stores"]["rounds"], "{at}: rounds");
    }
}
