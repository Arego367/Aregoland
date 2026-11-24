//! The Nest placements and distribution against the web app's vectors
//! (cloud-nest-placements.json, 3835m card 10; writer
//! `scripts/native-shared/vectors/cloud-nest-placements.ts`, written before
//! the web ran them on the core). Every step replays through the JSON face as
//! the adapters (`nest-placement-sync.ts`, `nest-distribution.ts`) call it —
//! the gate through card 0 (`nestGate`), the rest through card 10
//! (`nestPlacements`) — and gives the same answer, the same change events,
//! the same record to the sync engine and the same stored map. The one
//! difference from the web's old behaviour is the gate on an unreadable map
//! (CEO 3835g: fail closed), which the file carries since 3835m.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{keys, KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const CHANGED: &str = "aregoland-nest-placements-changed";

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/cloud-nest-placements.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The browser's store: a refused write stays on a shelf that reads see
/// until the store takes writes again.
#[derive(Default)]
struct Browser {
    inner: MemoryStore,
    full: AtomicBool,
    shelf: Mutex<HashMap<String, Vec<u8>>>,
}

impl Store for Browser {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        if let Some(v) = self.shelf.lock().unwrap().get(key.name()) {
            return Ok(Some(v.clone()));
        }
        self.inner.get(key)
    }
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.full.load(Ordering::SeqCst) {
            self.shelf.lock().unwrap().insert(key.name().to_string(), value.to_vec());
            return Err(StoreError::Backend("QuotaExceededError".into()));
        }
        self.shelf.lock().unwrap().remove(key.name());
        self.inner.put(key, value)
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.shelf.lock().unwrap().remove(key.name());
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

fn text(v: &Value) -> Value {
    v.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null)
}

#[test]
fn every_placement_step_as_the_web_did_it() {
    let v = vectors();
    let store = Arc::new(Browser::default());
    let m = std::cell::RefCell::new(AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) }));
    let ask = |q: Value| m.borrow().query(Card::Cloud, json!({ "nestPlacements": q })).unwrap();
    let act = |a: Value| m.borrow_mut().act(Card::Cloud, json!({ "nestPlacements": a })).unwrap();
    let gate = |q: Value| m.borrow().query(Card::App, json!({ "nestGate": q })).unwrap();
    let mut own: Option<String> = None;
    let mut roster: Vec<String> = Vec::new();

    for (i, s) in v["steps"].as_array().unwrap().iter().enumerate() {
        let at = s["at"].as_str().unwrap();
        let mut events = 0;
        let mut sent: Vec<Value> = Vec::new();
        let me = json!(own);
        let announce = |sent: &mut Vec<Value>| {
            let rec = act(json!({ "op": "ensureSelf", "self": me, "at": at }));
            if let Some(t) = rec.as_str() {
                sent.push(serde_json::from_str(t).unwrap());
            }
        };
        let ret = match s["op"].as_str().unwrap() {
            "identity" => {
                own = s["id"].as_str().map(str::to_string);
                Value::Null
            }
            "roster" => {
                roster = s["rosterIds"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
                Value::Null
            }
            "store" => {
                match s["raw"].as_str() {
                    Some(raw) => store.inner.put(&keys::AREGOLAND_NEST_PLACEMENTS, raw.as_bytes()).unwrap(),
                    None => store.inner.remove(&keys::AREGOLAND_NEST_PLACEMENTS).unwrap(),
                }
                Value::Null
            }
            "full" => {
                let on = s["on"].as_bool().unwrap();
                store.full.store(on, Ordering::SeqCst);
                if !on {
                    store.shelf.lock().unwrap().clear();
                }
                Value::Null
            }
            "gate" => json!({
                "suppressed": gate(json!({ "q": "suppressed", "pot": s["pot"], "self": me })),
                "emit": gate(json!({ "q": "suppressEmit", "type": s["type"], "pot": s["pot"], "self": me })),
            }),
            "own" => ask(json!({ "q": "own", "self": me, "area": s["area"] })),
            "map" => ask(json!({ "q": "map" })),
            "known" => Value::String(serde_json::to_string(&ask(json!({ "q": "known", "self": me, "roster": roster }))).unwrap()),
            "set" => {
                if act(json!({ "op": "setOwn", "self": me, "area": s["area"], "placement": s["placement"], "at": at })) == json!(true) {
                    events += 1;
                    announce(&mut sent);
                }
                Value::Null
            }
            "announce" => {
                announce(&mut sent);
                Value::Null
            }
            "merge" => {
                let r = act(json!({ "op": "merge", "self": me, "record": s["record"] }));
                if r == json!(true) {
                    events += 1;
                }
                r
            }
            "prune" => {
                // A read that throws asks nothing; since 5200z the core weighs the answer itself.
                let snap = &s["snapshot"];
                if snap.is_object() {
                    let allowed: Vec<Value> = snap["devices"].as_array().unwrap().iter().map(|d| d["deviceId"].clone()).collect();
                    if act(json!({ "op": "prune", "self": me, "answer": snap["self"], "allowed": allowed })) == json!(true) {
                        events += 1;
                    }
                }
                Value::Null
            }
            "forget" => {
                let r = act(json!({ "op": "forget", "self": me, "deviceId": s["id"] }));
                if r == json!(true) {
                    events += 1;
                }
                r
            }
            other => panic!("step {i}: unknown op {other}"),
        };
        let what = format!("step {i} {}", s);
        assert_eq!(ret, s["ret"], "{what}: answer");
        let want_events = s["events"].as_array().unwrap().iter().filter(|e| *e == CHANGED).count();
        assert_eq!(events, want_events, "{what}: change events");
        let want_sent: Vec<Value> = s["sent"].as_array().unwrap().iter().map(|x| text(x)["item"].clone()).collect();
        assert_eq!(sent, want_sent, "{what}: to the sync engine");
        let stored = store.inner.get(&keys::AREGOLAND_NEST_PLACEMENTS).unwrap().map(|b| String::from_utf8(b).unwrap());
        assert_eq!(json!(stored), s["stored"], "{what}: stored map");
    }

    let d = &v["distribution"];
    let map = d["map"].as_str().unwrap();
    let known = &d["known"];
    for r in d["rows"].as_array().unwrap() {
        let (area, own) = (&r["area"], &r["own"]);
        assert_eq!(ask(json!({ "q": "placementFor", "map": map, "device": own, "area": area })), r["placement"], "placement {r}");
        assert_eq!(serde_json::to_string(&ask(json!({ "q": "holders", "map": map, "area": area, "known": known }))).unwrap(), r["holders"].as_str().unwrap(), "holders {r}");
        assert_eq!(serde_json::to_string(&ask(json!({ "q": "targets", "map": map, "area": area, "self": own, "known": known }))).unwrap(), r["targets"].as_str().unwrap(), "targets {r}");
        assert_eq!(ask(json!({ "q": "plan", "map": map, "area": area, "self": own, "known": known })), r["plan"], "plan {r}");
    }
    for k in d["kinds"].as_array().unwrap() {
        assert_eq!(ask(json!({ "q": "kind", "placement": k["placement"] })), json!({ "hold": k["hold"], "emit": k["emit"], "drop": k["drop"] }), "kind {k}");
    }
    for p in d["potAreas"].as_array().unwrap() {
        assert_eq!(ask(json!({ "q": "areaForPot", "pot": p["pot"] })), p["area"], "pot area {p}");
    }
}
