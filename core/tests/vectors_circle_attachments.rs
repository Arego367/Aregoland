//! The group attachments' records, against the web app's vectors
//! (circle-attachments.json; writer
//! `scripts/native-shared/vectors/circle-attachments.ts`, written before the
//! web ran them on the core): card 11's parts `attachments` (the queue of
//! every line, the orphan run's record) and `attachmentHead` (the head on the
//! line, the sender binding) replay every step through the JSON face as the
//! web's adapter calls them, and give the same answers, the same events and
//! the same stored bytes.
//!
//! The rig plays the adapter's part: the entry the web stamped (`stamped`),
//! the answers the core asks for (`{need}`: account proof = the same id or
//! both my own devices; a task's allowed ids = what the web answered,
//! `taskAnswer`) and a store with the web's shelf of refused writes.

use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::crypto;
use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-attachments.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

const KEYS: [&str; 4] = [
    "aregoland_attachment_orphans",
    "aregoland_attachment_pending_me1:a1",
    "aregoland_attachment_pending_me1:b1",
    "aregoland_attachment_pending_me1:c1",
];
const SHELF_MAX: usize = 512 * 1024;
const SHELF_TOTAL: usize = 2 * 1024 * 1024;
const PENDING_EVENT: &str = "aregoland-circle-pending-changed";

#[derive(Default)]
struct Browser {
    inner: MemoryStore,
    shelf: Mutex<Vec<(String, String)>>,
    full: AtomicBool,
}

fn units(s: &str) -> usize {
    s.encode_utf16().count()
}

impl Store for Browser {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        if let Some((_, v)) = self.shelf.lock().unwrap().iter().find(|(k, _)| k == key.name()) {
            return Ok(Some(v.clone().into_bytes()));
        }
        self.inner.get(key)
    }
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        let text = String::from_utf8(value.to_vec()).unwrap();
        let mut shelf = self.shelf.lock().unwrap();
        if self.full.load(Ordering::SeqCst) {
            shelf.retain(|(k, _)| k != key.name());
            let total: usize = shelf.iter().map(|(k, v)| units(k) + units(v)).sum();
            let cost = units(key.name()) + units(&text);
            if cost <= SHELF_MAX && total + cost <= SHELF_TOTAL {
                shelf.push((key.name().to_string(), text));
            }
            return Err(StoreError::Backend("QuotaExceededError".into()));
        }
        self.inner.put(key, value)?;
        shelf.retain(|(k, _)| k != key.name());
        for (k, v) in shelf.drain(..) {
            self.inner.put(&LocalKey::known(&k).unwrap(), v.as_bytes())?;
        }
        Ok(())
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.shelf.lock().unwrap().retain(|(k, _)| k != key.name());
        self.inner.remove(key)
    }
    /// `listLocalKeys(prefix)`: the store's and the shelf's.
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        let mut out = self.inner.members(family)?;
        for (k, _) in self.shelf.lock().unwrap().iter() {
            if k.starts_with(family.prefix()) && !out.iter().any(|o| o.name() == k) {
                out.push(LocalKey::known(k).unwrap());
            }
        }
        Ok(out)
    }
}

struct Rig {
    m: AppModel,
    store: Arc<Browser>,
    now: Arc<AtomicI64>,
    own: Vec<String>,
}

fn rig() -> Rig {
    let store = Arc::new(Browser::default());
    let now = Arc::new(AtomicI64::new(0));
    let clock_now = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || clock_now.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now, own: Vec::new() }
}

/// What the adapter makes of a refusal: the TypeError JavaScript threw.
fn thrown(r: Result<Value, CoreError>) -> Result<Value, Value> {
    match r {
        Ok(v) => Ok(v),
        Err(CoreError::Refused("cooking-type-error" | "people-type-error")) => Err(json!({ "throws": "TypeError" })),
        Err(e) => panic!("{e}"),
    }
}

fn rec(text: Option<String>) -> Value {
    match text {
        None => Value::Null,
        Some(t) if units(&t) > 10_000 => json!({ "length": units(&t), "sha256": crypto::hex(&crypto::sha256(&[t.as_bytes()])) }),
        Some(t) => Value::String(t),
    }
}

impl Rig {
    fn key(&self, name: &str) -> LocalKey {
        LocalKey::known(name).unwrap()
    }
    fn committed(&self, key: &str) -> Option<String> {
        self.store.get_committed(&self.key(key)).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn seen(&self, key: &str) -> Option<String> {
        self.store.get(&self.key(key)).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn answer(&self, need: &Value, st: &Value) -> Value {
        let args: Vec<Option<Value>> =
            need["args"].as_array().unwrap().iter().map(|a| a.as_str().map(|t| serde_json::from_str(t).unwrap())).collect();
        match need["fn"].as_str().unwrap() {
            "accountProven" => {
                let id = |v: &Option<Value>| v.as_ref().and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
                let (Some(a), Some(b)) = (id(&args[0]), id(&args[1])) else { return Value::Bool(false) };
                Value::Bool(a == b || (self.own.contains(&a) && self.own.contains(&b)))
            }
            "taskAllowed" => match st["taskAnswer"].as_str() {
                Some(t) => serde_json::from_str(t).unwrap(),
                None => panic!("a task answer was asked for a step that has none"),
            },
            other => panic!("no rule {other}"),
        }
    }
    fn head(&mut self, st: &Value, mut body: Value) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        loop {
            body["answers"] = Value::Object(answers.clone());
            let d = self.m.query(Card::Circle, json!({ "attachmentHead": body.clone() }))?;
            match d.get("need") {
                Some(need) => {
                    for n in need.as_array().unwrap() {
                        let k = n["key"].as_str().unwrap().to_string();
                        assert!(!answers.contains_key(&k), "asked twice: {k}");
                        answers.insert(k, self.answer(n, st));
                    }
                }
                None => return Ok(d),
            }
        }
    }
    fn act(&mut self, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::Circle, json!({ "attachments": a }))
    }
    fn ask(&self, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::Circle, json!({ "attachments": q }))
    }
}

/// The step's answer as the file holds it, and how many state-line events it fired.
fn step(r: &mut Rig, st: &Value) -> Result<(Value, usize), Value> {
    let op = st["op"].as_str().unwrap();
    let told = |d: &Value| usize::from(d["told"].as_bool().unwrap());
    Ok(match op {
        "raw" => {
            let key = r.key(st["key"].as_str().unwrap());
            match st["value"].as_str() {
                Some(t) => r.store.inner.put(&key, t.as_bytes()).unwrap(),
                None => r.store.inner.remove(&key).unwrap(),
            }
            (Value::Null, 0)
        }
        "full" => {
            let on = st["on"].as_bool().unwrap();
            r.store.full.store(on, Ordering::SeqCst);
            if !on {
                r.store.shelf.lock().unwrap().clear();
            }
            (Value::Null, 0)
        }
        "identity" => {
            let s = |v: &Value| v.as_str().unwrap().to_string();
            r.own = std::iter::once(s(&st["deviceId"])).chain(st["linked"].as_array().unwrap().iter().map(s)).collect();
            (Value::Null, 0)
        }
        "load" => {
            let t = thrown(r.ask(json!({ "q": "pending", "room": st["room"] })))?;
            let t = t.as_str().unwrap().to_string();
            if st["count"].as_bool() == Some(true) {
                let n = serde_json::from_str::<Value>(&t).unwrap().as_array().unwrap().len();
                (Value::String(n.to_string()), 0)
            } else {
                (rec(Some(t)), 0)
            }
        }
        "rooms" => (Value::String(thrown(r.ask(json!({ "q": "rooms" })))?.to_string()), 0),
        "add" => {
            let d = thrown(r.act(json!({ "op": "add", "room": st["room"], "item": st["item"], "stamped": st["stamped"] })))?;
            (Value::String(d["ok"].to_string()), told(&d))
        }
        "remove" => {
            let d = thrown(r.act(json!({ "op": "remove", "room": st["room"], "id": Value::String(st["id"].to_string()) })))?;
            (Value::Null, told(&d))
        }
        "write" => {
            let d = thrown(r.act(json!({ "op": "write", "room": st["room"], "items": st["items"] })))?;
            (Value::String(d["ok"].to_string()), told(&d))
        }
        "drop" => {
            let d = thrown(r.act(json!({ "op": "drop", "ids": st["ids"].to_string() })))?;
            (Value::Null, d["told"].as_u64().unwrap() as usize)
        }
        "orphans" => {
            let d = thrown(r.act(json!({ "op": "orphans", "listing": st["listing"].to_string(), "now": st["now"] })))?;
            (rec(Some(d.as_str().unwrap().to_string())), 0)
        }
        "head" => {
            let d = thrown(r.head(st, json!({ "q": "read", "head": st["head"] })))?;
            (rec(Some(d.as_str().unwrap().to_string())), 0)
        }
        "admit" => {
            let d = thrown(r.head(st, json!({ "q": "admit", "info": st["info"], "peer": st["peer"] })))?;
            (Value::String(d.to_string()), 0)
        }
        other => panic!("no op {other}"),
    })
}

#[test]
fn the_records_and_the_head_as_the_web_kept_them() {
    let doc = vectors();
    let mut steps = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let mut r = rig();
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_f64().unwrap() as i64, Ordering::SeqCst);
            let at = format!("{name} step {i} ({})", st["op"]);
            let (ret, events) = match step(&mut r, st) {
                Ok(x) => x,
                Err(thrown) => (thrown, 0),
            };
            assert_eq!(ret, st["ret"], "{at}: answer");
            let want_events = st["events"].as_array().unwrap().iter().filter(|e| *e == PENDING_EVENT).count();
            assert_eq!(events, want_events, "{at}: events");
            for k in KEYS {
                assert_eq!(rec(r.committed(k)), st["after"]["store"][k], "{at}: stored {k}");
                let shelf = st["after"]["shelf"].get(k).cloned();
                let seen = r.seen(k);
                if seen != r.committed(k) {
                    assert_eq!(Some(rec(seen)), shelf, "{at}: shelf {k}");
                } else {
                    assert_eq!(shelf, None, "{at}: shelf {k}");
                }
            }
            steps += 1;
        }
    }
    assert!(steps > 150, "the file holds every step");
}
