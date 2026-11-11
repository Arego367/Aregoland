//! Card 0's part `delivery`, the ended-order sweep (4454s), against the web
//! app's own runs (`vectors/ended-orders.json`, writer
//! `scripts/native-shared/vectors/ended-orders.ts`): every step replayed
//! through the JSON face the adapters call — the queue (`q…`), the ledger
//! notes, and the sweep as `ended-orders.ts` runs it now (`endedFamilies`,
//! the orders of each family, `endedDue` with what the contact card held each
//! deadline to, then `ended` and `qRemove` per leaving order). Each step must
//! give the web's result, leave the same orders per target and the same
//! ended targets in the ledger.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::store::{Store, StoreError};
use aregoland_core::transport::delivery::json::{js, Json};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const ME: &str = "AL-ME-0001";

#[derive(Default)]
struct Plain(Mutex<BTreeMap<String, Vec<u8>>>);

impl Store for Plain {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        Ok(self.0.lock().unwrap().get(key.name()).cloned())
    }
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        self.0.lock().unwrap().insert(key.name().to_string(), value.to_vec());
        Ok(())
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.0.lock().unwrap().remove(key.name());
        Ok(())
    }
    fn members(&self, _family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        Ok(vec![])
    }
}

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/ended-orders.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// An action's answer: the `ret` of `{ret, changed, …}`, as JSON text kept in member order.
fn act(m: &mut AppModel, x: Value) -> Json {
    match m.act(Card::App, json!({ "delivery": x })).unwrap() {
        Value::String(s) => js::parse(&s).unwrap().field("ret").cloned().unwrap_or(Json::Null),
        other => panic!("{other}"),
    }
}

fn ask(m: &AppModel, x: Value) -> Value {
    match m.query(Card::App, json!({ "delivery": x })).unwrap() {
        Value::String(s) => serde_json::from_str(&s).unwrap(),
        other => panic!("{other}"),
    }
}

fn arr(j: &Json) -> &[Json] {
    match j {
        Json::Arr(a) => a,
        _ => &[],
    }
}

fn s<'a>(j: &'a Json, k: &str) -> &'a str {
    j.field(k).and_then(Json::str).unwrap_or("")
}

fn plain(a: &Value, k: &str) -> Value {
    a.get(k).cloned().unwrap_or(Value::Null)
}

#[test]
fn every_sweep_as_the_web_swept() {
    let v = vectors();
    let store = Arc::new(Plain::default());
    let mut m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let mut sweeps = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        store.0.lock().unwrap().clear();
        act(&mut m, json!({ "op": "qFlush", "me": ME }));
        act(&mut m, json!({ "op": "flush" }));
        for (i, step) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let text = step["args"].as_str().unwrap();
            let a: Value = serde_json::from_str(text).unwrap();
            let aj = js::parse(text).unwrap();
            let now = a["now"].as_i64().unwrap();
            let op = a["op"].as_str().unwrap();
            let at = format!("{} step {i} ({op})", sc["name"]);
            let result: Value = match op {
                "enqueue" => {
                    let order = js::stringify(aj.field("order").unwrap());
                    let r = act(&mut m, json!({ "op": "qEnqueue", "me": ME, "now": now, "family": a["family"], "kind": a["kind"], "target": a["target"],
                        "receipt": a["receipt"], "order": order, "tried": 0 }));
                    serde_json::from_str(&js::stringify(&r)).unwrap()
                }
                "parked" => {
                    act(&mut m, json!({ "op": "parked", "id": a["id"], "target": a["target"], "receipt": a["receipt"], "now": now }));
                    Value::Null
                }
                "deadlines" => {
                    act(&mut m, json!({ "op": "qDeadlines", "me": ME, "now": now, "target": a["target"], "until": a["until"], "receipt": plain(&a, "receipt") }));
                    Value::Null
                }
                "update" => {
                    // The web's `{...o, ...set}`: each member set in its place, a new one at the end.
                    let list = act(&mut m, json!({ "op": "qLoad", "me": ME, "target": a["target"] }));
                    let mut order = arr(&list).iter().find(|o| s(o, "receipt") == a["receipt"].as_str().unwrap()).cloned().unwrap();
                    if let (Json::Obj(members), Some(Json::Obj(set))) = (&mut order, aj.field("set")) {
                        for (k, val) in set {
                            match members.iter_mut().find(|(x, _)| x == k) {
                                Some(slot) => slot.1 = val.clone(),
                                None => members.push((k.clone(), val.clone())),
                            }
                        }
                    }
                    act(&mut m, json!({ "op": "qUpdate", "me": ME, "now": now, "target": a["target"], "receipt": a["receipt"], "payload": js::stringify(&order) }));
                    Value::Null
                }
                "attempts" => {
                    let mut last = Json::Null;
                    for _ in 0..a["n"].as_u64().unwrap() {
                        last = act(&mut m, json!({ "op": "qAttempt", "me": ME, "now": now, "target": a["target"], "receipt": a["receipt"] }));
                    }
                    serde_json::from_str(&js::stringify(&last)).unwrap()
                }
                // The contact card's store: its answer is in the vectors at each sweep.
                "absence" => Value::Null,
                "sweep" => {
                    sweeps += 1;
                    let holds: Vec<(String, String, Value)> = step["holds"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .map(|h| (h[0].as_str().unwrap().to_string(), h[1].as_str().unwrap().to_string(), h[2].clone()))
                        .collect();
                    let families = ask(&m, json!({ "q": "endedFamilies" }));
                    let mut orders = Vec::new();
                    for f in families.as_array().unwrap() {
                        for o in arr(&act(&mut m, json!({ "op": "qOfFamily", "me": ME, "family": f }))) {
                            let hold = holds.iter().find(|(t, r, _)| t == s(o, "target") && r == s(o, "receipt")).map_or(Value::Null, |h| h.2.clone());
                            orders.push(json!({ "order": js::stringify(o), "hold": hold }));
                        }
                    }
                    let leaving = ask(&m, json!({ "q": "endedDue", "orders": orders, "now": now, "keepMs": a["keepMs"] }));
                    let mut left = 0;
                    for pair in leaving.as_array().unwrap() {
                        let target = &pair[0];
                        for r in pair[1].as_array().unwrap() {
                            act(&mut m, json!({ "op": "ended", "target": target, "receipt": r, "now": now }));
                        }
                        left += arr(&act(&mut m, json!({ "op": "qRemove", "me": ME, "target": target, "receipts": pair[1] }))).len();
                    }
                    json!(left)
                }
                other => panic!("unknown op {other}"),
            };
            assert_eq!(result, step["result"], "{at}: result");
            for (target, want) in step["queue"].as_object().unwrap() {
                let list = act(&mut m, json!({ "op": "qLoad", "me": ME, "target": target }));
                let mut got: Vec<&str> = arr(&list).iter().map(|o| s(o, "receipt")).collect();
                got.sort();
                assert_eq!(json!(got), *want, "{at}: queue of {target}");
            }
            for (id, want) in step["ended"].as_object().unwrap() {
                let rec = act(&mut m, json!({ "op": "ledgerGet", "id": id }));
                let record = if rec == Json::Null { Value::Null } else { json!(js::stringify(&rec)) };
                assert_eq!(ask(&m, json!({ "q": "endedTargets", "record": record })), *want, "{at}: ended targets of {id}");
            }
        }
    }
    assert!(sweeps >= 9, "the sweeps ran");
}
