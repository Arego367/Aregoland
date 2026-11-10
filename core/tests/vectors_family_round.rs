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
    let room = |name: &str| families::AREGOLAND_FAMILY_ROUND_PENDING_.key(name);
    for (i, step) in steps.iter().enumerate() {
        let at = format!("family round step {i} {} {}", step["op"], step["label"]);
        let t = step["now"].as_i64().unwrap();
        now.store(t, Ordering::SeqCst);
        let label = step["label"].as_str().unwrap_or("");
        let s = |k: &str| step[k].as_str().unwrap().to_string();
        let res: Result<Value, String> = match step["op"].as_str().unwrap() {
            "raw" => {
                let k = s("key");
                let key = match k.as_str() {
                    "aregoland_identity" => keys::AREGOLAND_IDENTITY,
                    "aregoland_linked_children" => keys::AREGOLAND_LINKED_CHILDREN,
                    "aregoland_family_round" => keys::AREGOLAND_FAMILY_ROUND,
                    other => room(other.strip_prefix("aregoland_family_round_pending_").unwrap_or_else(|| panic!("{at}: no key {other}"))),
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
            "all" => r.call(false, json!({ "q": "pending", "room": "none" })).map(|t| json!(text(t).as_array().unwrap().len())),
            "addPending" if label == "12 children (10 kept)" => Ok(Value::Array(
                (0..12)
                    .map(|i| {
                        let rd = format!(r#"{{"childId":"C{i}","guardianIds":["G1","G2"],"siblingIds":[],"sentBy":"C{i}","updatedAt":"x"}}"#);
                        r.call(true, json!({ "op": "addPending", "room": "R2", "round": rd })).unwrap()["stored"].clone()
                    })
                    .collect(),
            )),
            "addPending" => r.call(true, json!({ "op": "addPending", "room": s("room"), "round": step["round"] })).map(|o| o["stored"].clone()),
            "removePending" => r.call(true, json!({ "op": "removePending", "room": s("room"), "round": step["round"] })).map(|o| o["stored"].clone()),
            "pending" => r.call(false, json!({ "q": "pending", "room": s("room") })).map(text),
            other => panic!("{at}: unknown op {other}"),
        };
        match (&res, step["error"].as_str()) {
            (Err(e), Some(_)) => assert!(e.contains("TypeError"), "{at}: threw {e}"),
            (Err(e), None) => panic!("{at}: the core threw {e}, the web did not"),
            (Ok(_), Some(w)) => panic!("{at}: the web {w}, the core did not"),
            (Ok(ret), None) => assert_eq!(ret, &step["ret"], "{at}: answer"),
        }
        assert_eq!(r.get(&keys::AREGOLAND_FAMILY_ROUND), step["stores"]["rounds"], "{at}: rounds");
        for name in ["R1", "R2", "R3"] {
            assert_eq!(r.get(&room(name)), step["stores"][name], "{at}: queue {name}");
        }
    }
}
