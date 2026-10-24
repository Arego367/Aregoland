//! Card 8 Discover, against the web app's vectors (discover.json, 3642u;
//! writer `scripts/native-shared/vectors/discover.ts`, written before the web
//! ran them on the core): the card replays every step through the JSON face
//! the web's adapter uses, and gives the same answers and stores the same
//! bytes — on a store that refuses writes too.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{families, KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/discover.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The browser's store behind the web's door: while `full`, a write is
/// refused and waits on the shelf, which `get` reads; removing clears both.
/// Turning `full` off is the writer's `resetLocalWriteState` (shelf emptied).
#[derive(Default)]
struct Browser {
    inner: MemoryStore,
    shelf: MemoryStore,
    full: AtomicBool,
}

impl Store for Browser {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        match self.shelf.get(key)? {
            Some(v) => Ok(Some(v)),
            None => self.inner.get(key),
        }
    }
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.full.load(Ordering::SeqCst) {
            self.shelf.put(key, value)?;
            return Err(StoreError::Backend("QuotaExceededError".into()));
        }
        self.shelf.remove(key)?;
        self.inner.put(key, value)
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.shelf.remove(key)?;
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

struct Rig {
    m: AppModel,
    store: Arc<Browser>,
    heard: Arc<std::sync::atomic::AtomicUsize>,
}

fn rig() -> Rig {
    let store = Arc::new(Browser::default());
    let changes = Changes::new();
    let heard = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let h = heard.clone();
    changes.subscribe(move |c| {
        if c == Card::Discover {
            h.fetch_add(1, Ordering::SeqCst);
        }
    });
    let cx = Context { store: store.clone(), world: World::Test, changes, clock: Clock::fixed(0) };
    Rig { m: AppModel::new(cx), store, heard }
}

/// What the adapter makes of a refusal: the TypeError JavaScript threw.
fn thrown(r: Result<Value, CoreError>) -> Value {
    match r {
        Ok(v) => v,
        Err(CoreError::Refused("discover-entry-null" | "discover-prefs-not-a-list")) => json!({ "throws": "TypeError" }),
        Err(e) => panic!("{e}"),
    }
}

impl Rig {
    fn ask(&self, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::Discover, json!({ "categories": q }))
    }
    fn act(&mut self, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::Discover, json!({ "categories": a }))
    }
    fn load(&self, device: &Value) -> Value {
        self.ask(json!({ "q": "load", "deviceId": device })).unwrap()
    }
    fn text(&self, name: &str) -> Value {
        let key = LocalKey::known(name).unwrap();
        self.store.get_committed(&key).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
    }
}

const EVENT: &str = "aregoland-discover-categories-changed";

#[test]
fn every_step_as_the_web_did_it() {
    let v = vectors();
    for sc in v["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let mut r = rig();
        for (k, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let op = st["op"].as_str().unwrap();
            let at = format!("{name} step {k} ({op})");
            let after = &st["after"];
            // The adapter reads the device (card 2's identity) and hands it in.
            let device = &after["deviceId"];
            let before = r.heard.load(Ordering::SeqCst);
            let mut announced = false;
            let ret = match op {
                "load" => r.load(device),
                "save" => {
                    let done = thrown(r.act(json!({ "op": "save", "deviceId": device, "prefs": st["prefs"] })));
                    announced = done == json!(true);
                    if done.is_boolean() { Value::Null } else { done }
                }
                "reset" => {
                    announced = r.act(json!({ "op": "reset", "deviceId": device })).unwrap() == json!(true);
                    Value::Null
                }
                "identity" => Value::Null,
                "full" => {
                    let on = st["on"].as_bool().unwrap();
                    r.store.full.store(on, Ordering::SeqCst);
                    if !on {
                        for key in r.store.shelf.members(&families::AREGOLAND_DISCOVER_CATEGORIES_V1_).unwrap() {
                            r.store.shelf.remove(&key).unwrap();
                        }
                    }
                    Value::Null
                }
                "raw" => {
                    let key = LocalKey::known(st["key"].as_str().unwrap()).unwrap();
                    match st["value"].as_str() {
                        Some(t) => r.store.inner.put(&key, t.as_bytes()).unwrap(),
                        None => r.store.inner.remove(&key).unwrap(),
                    }
                    Value::Null
                }
                other => panic!("no op {other}"),
            };
            assert_eq!(ret, st["ret"], "{at}: answer");
            let fired = st["events"].as_array().unwrap().iter().filter(|e| *e == EVENT).count();
            assert_eq!(usize::from(announced), fired, "{at}: event");
            assert_eq!(r.heard.load(Ordering::SeqCst) - before, fired, "{at}: change notice");
            for (key, want) in after["store"].as_object().unwrap() {
                assert_eq!(r.text(key), *want, "{at}: {key}");
            }
            assert_eq!(r.load(device), after["load"], "{at}: load");
        }
    }
}

#[test]
fn the_rules_and_tables() {
    let v = vectors();
    let r = rig();
    let read = r.m.read(Card::Discover).unwrap();
    assert_eq!(read["defaultOrder"], v["defaultOrder"]);
    assert_eq!(families::AREGOLAND_DISCOVER_CATEGORIES_V1_.prefix(), v["prefix"].as_str().unwrap());
    assert_eq!(EVENT, v["event"].as_str().unwrap());
    for c in v["parse"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "parse", "raw": c["raw"] })).unwrap(), c["prefs"], "parse {}", c["raw"]);
    }
    for c in v["isDefault"].as_array().unwrap() {
        assert_eq!(thrown(r.ask(json!({ "q": "isDefault", "prefs": c["prefs"] }))), c["ret"], "isDefault {}", c["prefs"]);
    }
    for lv in v["screen"].as_array().unwrap() {
        for c in lv["shown"].as_array().unwrap() {
            // The screen holds what `load` gave; the gate's answer is card 0's.
            let prefs = r.ask(json!({ "q": "parse", "raw": c["raw"] })).unwrap();
            let got = r.ask(json!({ "q": "shown", "prefs": prefs.to_string(), "screenBlocked": lv["screenBlocked"] })).unwrap();
            assert_eq!(got, c["shown"], "level {} {}", lv["level"], c["raw"]);
        }
    }
}

/// The shape at the border is strict: an unknown member or variant is a
/// format error, never a guess.
#[test]
fn the_border_takes_only_its_shapes() {
    let mut r = rig();
    for q in [
        json!({ "q": "load", "deviceId": "d", "x": 1 }),
        json!({ "q": "nope" }),
        json!({ "q": "shown", "prefs": "[]" }),
        json!({ "q": "shown", "prefs": "[]", "screenBlocked": "false" }),
        json!({ "q": "isDefault" }),
        json!({ "q": "load", "deviceId": 5 }),
    ] {
        assert!(matches!(r.ask(q.clone()), Err(CoreError::Format(_))), "{q}");
    }
    assert!(matches!(r.m.query(Card::Discover, json!({ "other": { "q": "load" } })), Err(CoreError::Format(_))));
    assert!(matches!(r.act(json!({ "op": "save", "deviceId": "d" })), Err(CoreError::Format(_))));
    assert!(matches!(r.act(json!({ "op": "drop", "deviceId": "d" })), Err(CoreError::Format(_))));
    assert!(matches!(r.act(json!({ "op": "save", "deviceId": "d", "prefs": "{" })), Err(CoreError::Format(_))));
    // An empty device id is no identity: nothing written, nothing announced.
    assert_eq!(r.act(json!({ "op": "save", "deviceId": "", "prefs": "[]" })).unwrap(), json!(false));
    assert_eq!(r.store.inner.members(&families::AREGOLAND_DISCOVER_CATEGORIES_V1_).unwrap().len(), 0);
}
