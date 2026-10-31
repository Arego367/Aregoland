//! The account card's guardian outbox part, against the web app's vectors
//! (account-guardian-outbox.json, 3900q; writer
//! `scripts/native-shared/vectors/account-guardian-outbox.ts`, written before
//! the web ran them on the core): every step through card 2's JSON face as
//! `guardian-delivery-outbox.ts` calls it — the same answers and the same
//! stored bytes after each step. The flush's stale check (over the approval
//! strings, part 2d) and re-signing are the web's: where a held package left
//! for that reason, the replay takes it from what the web left.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    now: Arc<AtomicI64>,
}

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Account, json!({ "guardianOutbox": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Account, json!({ "guardianOutbox": a })).unwrap_or_else(|e| panic!("{a}: {e}"))["answer"].clone()
    }
    fn stored(&self) -> Value {
        self.store.get(&keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES).unwrap().map_or(Value::Null, |b| json!(String::from_utf8(b).unwrap()))
    }
    fn set(&self, v: &Value) {
        match v.as_str() {
            Some(t) => self.store.put(&keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES, t.as_bytes()).unwrap(),
            None => self.store.remove(&keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES).unwrap(),
        }
    }
    fn items(&self) -> Vec<Value> {
        serde_json::from_str(self.ask(json!({ "q": "items" })).as_str().unwrap()).unwrap()
    }
}

/// The held message's text in the web's key order.
fn message_text(store: &Value, child: &str, key: &str) -> Option<String> {
    let Some(Jv::Arr(list)) = Jv::parse(store.as_str()?) else { return None };
    list.iter().find(|i| i.get("childId").is_some_and(|c| c.is_str(child)) && i.get("key").is_some_and(|x| x.is_str(key))).and_then(|i| i.get("message")).map(Jv::text)
}

fn held_in(store: &Value, child: &str, key: &str) -> Option<Value> {
    let list: Vec<Value> = serde_json::from_str(store.as_str()?).ok()?;
    list.into_iter().find(|i| i["childId"] == json!(child) && i["key"] == json!(key))
}

#[test]
fn the_outbox_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/account-guardian-outbox.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let k = v["child"]["id"].as_str().unwrap().to_string();
    let k2 = v["other"]["id"].as_str().unwrap().to_string();
    let g = v["guardian"]["id"].as_str().unwrap().to_string();
    let steps = v["steps"].as_array().unwrap();
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut r = Rig { m: AppModel::new(cx), store, now };
    for (i, step) in steps.iter().enumerate() {
        let at = format!("outbox step {i} {} {}", step["op"], step["label"]);
        r.now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
        let op = step["op"].as_str().unwrap();
        let ret = &step["ret"];
        let check_ret = |got: Value| assert_eq!(&got, ret, "{at}: answer");
        match op {
            "raw" => r.set(&step["value"]),
            "clock" | "keys" => {}
            "load" => check_ret(json!(r.items())),
            "waiting" => {
                let w = r.ask(json!({ "q": "waiting", "devices": [k, k2], "prefix": "", "keysOnly": false }));
                check_ret(json!({ "devices": w["devices"], "next": w["nextChangeInMs"] }));
            }
            "waitingKeys" => check_ret(r.ask(json!({ "q": "waiting", "devices": [k], "prefix": "setting:", "keysOnly": true }))),
            "refusedKeys" => check_ret(r.ask(json!({ "q": "refused", "devices": [k, k2], "prefix": "" }))),
            "heldKeys" => check_ret(r.ask(json!({ "q": "held", "devices": [k], "prefix": "contact:" }))),
            "has" => check_ret(r.ask(json!({ "q": "has" }))),
            "enqueue" | "send" => {
                let (c, key) = (step["childId"].as_str().unwrap(), step["key"].as_str().unwrap());
                let message = message_text(&step["store"], c, key).unwrap_or("{}".into());
                let a = r.act(json!({ "op": "enqueue", "child": c, "key": key, "message": message }));
                check_ret(json!(a.get("stored").and_then(Value::as_bool).unwrap_or(false)));
                if op == "send" {
                    let s = r.ask(json!({ "q": "stamped", "child": c, "key": key }));
                    let sent: Value = serde_json::from_str(s["message"].as_str().unwrap()).unwrap();
                    assert_eq!(sent, step["relayed"][0], "{at}: the package as it went out");
                }
            }
            "remove" => {
                r.act(json!({ "op": "remove", "child": step["childId"], "key": step["key"] }));
            }
            "supersede" => {
                let a = r.act(json!({ "op": "supersede", "child": k, "key": "setting:fsk", "at": step["at"] }));
                check_ret(a["dropped"].clone());
            }
            "gap" => check_ret(r.ask(json!({ "q": "gap", "n": step["n"] }))),
            "ackData" => check_ret(json!([
                r.ask(json!({ "q": "ackData", "child": "k", "key": "setting:world", "timestamp": "t", "deliveryAt": "" })),
                r.ask(json!({ "q": "ackData", "child": "k", "key": "setting:world", "timestamp": "t", "deliveryAt": "123" })),
            ])),
            "refusalData" => check_ret(r.ask(json!({ "q": "refusalData", "child": "k", "key": "contact:c", "timestamp": "t", "deliveryAt": "123", "reason": "unsigned" }))),
            "ack" => {
                if ret.is_string() {
                    continue;
                }
                r.act(json!({ "op": "ack", "message": ret["handled"] }));
            }
            "refuse" => {
                let key = step["key"].as_str().unwrap();
                let held_at = held_in(&r.stored(), &k, key).map(|i| i["createdAt"].to_string()).unwrap_or("0".into());
                let may = r.act(json!({
                    "op": "mayRefuse", "guardianId": g, "key": key, "deliveryAt": held_at, "reason": step["reason"],
                    "myGuardian": true, "claimed": false, "confirmed": true,
                }));
                assert_eq!(!may.is_null(), ret["sent"] == json!(true), "{at}: sent");
                if !may.is_null() {
                    r.act(json!({ "op": "refusalSent", "once": may["once"] }));
                    let out = r.act(json!({ "op": "refusal", "message": ret["handled"] }));
                    assert_eq!(out["marked"], ret["verdict"], "{at}: verdict");
                }
            }
            "flush" | "flushChild" | "flushChild again (gap)" => {
                if op == "flush" {
                    r.act(json!({ "op": "resetPull" }));
                }
                let child = if op == "flush" { Value::Null } else { json!(k) };
                let plan = r.act(json!({ "op": "flushPlan", "child": child }));
                let pending: Vec<Value> = serde_json::from_str(plan["pending"].as_str().unwrap()).unwrap();
                let mut relayed = 0;
                for item in pending {
                    let (c, key, created) = (item["childId"].clone(), item["key"].clone(), item["createdAt"].clone());
                    let kind = item["message"]["type"].as_str().unwrap_or("").to_string();
                    if r.ask(json!({ "q": "retired", "kind": kind })) == json!(true) {
                        r.act(json!({ "op": "remove", "child": c, "key": key, "createdAt": created }));
                        continue;
                    }
                    if r.ask(json!({ "q": "needsSignature", "message": item["message"] })) == json!(true) {
                        r.act(json!({ "op": "markRefused", "child": c, "key": key, "createdAt": created }));
                        continue;
                    }
                    // The web's stale check: it left when the web removed it.
                    if held_in(&step["store"], c.as_str().unwrap(), key.as_str().unwrap()).is_none() {
                        r.act(json!({ "op": "remove", "child": c, "key": key, "createdAt": created }));
                        continue;
                    }
                    if op != "flush" && r.act(json!({ "op": "takePull", "child": c, "key": key, "createdAt": created })) != json!(true) {
                        continue;
                    }
                    relayed += 1;
                }
                if op == "flush" {
                    assert_eq!(relayed, ret.as_array().unwrap().len(), "{at}: relayed");
                } else {
                    check_ret(json!(relayed));
                }
            }
            "resend" => {
                for item in r.items().into_iter().filter(|i| i["key"] == json!("contact:c2") && !i["refusedAt"].is_null()) {
                    let fresh = message_text(&step["store"], &k, "contact:c2").unwrap();
                    r.act(json!({ "op": "replace", "child": item["childId"], "key": "contact:c2", "createdAt": item["createdAt"], "message": fresh }));
                }
            }
            "clear" => {
                r.act(json!({ "op": "clear", "child": step["childId"] }));
            }
            other => panic!("{at}: no op {other}"),
        }
        assert_eq!(r.stored(), step["store"], "{at}: stored");
    }
}
