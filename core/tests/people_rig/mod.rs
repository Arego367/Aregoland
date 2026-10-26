//! The replay rig card 4's vector tests share (3882a/b): the browser's store
//! with the web's shelf, the app model on it, and the helpers the steps use.
#![allow(dead_code)]

use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use aregoland_core::jsv::jv::Jv;
use serde_json::{json, Value};

pub fn vectors(name: &str) -> Value {
    let p = format!("{}/../native/shared/generated/vectors/people-{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// `local-store.ts`: what the shelf of refused writes takes.
pub const SHELF_MAX: usize = 512 * 1024;
pub const SHELF_TOTAL: usize = 2 * 1024 * 1024;
/// `device-sync-clock.ts`.
pub const MAX_FUTURE_SKEW_MS: i64 = 5 * 60 * 1000;

/// The browser's store with the web's shelf: while `full`, a write is refused
/// and kept on the shelf if it fits (`readLocal` then gives it back).
#[derive(Default)]
pub struct Browser {
    pub inner: MemoryStore,
    pub shelf: Mutex<Vec<(String, String)>>,
    pub full: AtomicBool,
    /// A quota over all keys (characters, as the browser counts them); `None` = none.
    pub quota: Mutex<Option<usize>>,
    /// What each committed key costs (name + value, in UTF-16 units).
    pub sizes: Mutex<std::collections::HashMap<String, usize>>,
}

impl Browser {
    /// Would `key = value` stay under the quota?
    fn fits(&self, key: &str, value: &str) -> bool {
        let Some(q) = *self.quota.lock().unwrap() else { return true };
        let sizes = self.sizes.lock().unwrap();
        let used: usize = sizes.values().sum();
        let before = sizes.get(key).copied().unwrap_or(0);
        used - before + units(key) + units(value) <= q
    }
    fn commit(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        self.inner.put(key, value)?;
        self.sizes.lock().unwrap().insert(key.name().to_string(), units(key.name()) + units(std::str::from_utf8(value).unwrap()));
        Ok(())
    }
    /// A raw `localStorage.setItem` / `removeItem` of a test step.
    pub fn raw_put(&self, key: &LocalKey, value: Option<&str>) {
        match value {
            None => {
                self.inner.remove(key).unwrap();
                self.sizes.lock().unwrap().remove(key.name());
            }
            Some(v) => self.commit(key, v.as_bytes()).unwrap(),
        }
    }
}

pub fn units(s: &str) -> usize {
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
        if self.full.load(Ordering::SeqCst) || !self.fits(key.name(), &text) {
            shelf.retain(|(k, _)| k != key.name());
            let total: usize = shelf.iter().map(|(k, v)| units(k) + units(v)).sum();
            let cost = units(key.name()) + units(&text);
            if cost <= SHELF_MAX && total + cost <= SHELF_TOTAL {
                shelf.push((key.name().to_string(), text));
            }
            return Err(StoreError::Backend("QuotaExceededError".into()));
        }
        self.commit(key, value)?;
        shelf.retain(|(k, _)| k != key.name());
        // retryShelf: what fits now goes in; the rest stays on the shelf.
        let waiting: Vec<(String, String)> = shelf.drain(..).collect();
        for (k, v) in waiting {
            if self.fits(&k, &v) {
                self.commit(&LocalKey::known(&k).unwrap(), v.as_bytes())?;
            } else {
                shelf.push((k, v));
            }
        }
        Ok(())
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.shelf.lock().unwrap().retain(|(k, _)| k != key.name());
        self.sizes.lock().unwrap().remove(key.name());
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

pub struct Rig {
    pub m: AppModel,
    pub store: Arc<Browser>,
    pub now: Arc<AtomicI64>,
    /// `loadIdentity()?.deviceId` as the `identity` steps set it.
    pub me: Option<String>,
}

pub fn rig() -> Rig {
    let store = Arc::new(Browser::default());
    let now = Arc::new(AtomicI64::new(0));
    let clock_now = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || clock_now.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now, me: None }
}

/// What the adapter makes of a refusal: the TypeError JavaScript threw.
pub fn thrown(r: Result<Value, CoreError>) -> Result<Value, Value> {
    match r {
        Ok(v) => Ok(v),
        Err(CoreError::Refused("people-type-error")) => Err(json!({ "throws": "TypeError" })),
        Err(e) => panic!("{e}"),
    }
}

pub fn s(v: &Value) -> String {
    v.as_str().unwrap_or_else(|| panic!("no string: {v}")).to_string()
}

pub fn opt_s(v: &Value) -> Option<String> {
    v.as_str().map(str::to_string)
}

/// `Date.parse(v) || 0` of the distributor's `tsMs` (ISO stamps).
pub fn ts_ms(v: &Value) -> i64 {
    v.as_str().filter(|t| !t.is_empty()).and_then(parse_iso).unwrap_or(0)
}

/// The step's caller object as the adapter hands it: its JSON text and
/// `Object.keys` — `undefFront` members first, then the text's own,
/// `undefBack` set to `undefined` (`JSON.stringify` drops those; a front
/// member that is set again keeps its front place).
pub fn caller(text: &str, st: &Value) -> (String, Vec<String>) {
    let base = Jv::parse(text).unwrap();
    let names = |k: &str| st[k].as_array().map(|a| a.iter().map(s).collect::<Vec<_>>()).unwrap_or_default();
    let mut o: aregoland_core::js::JsObject<Option<Jv>> = aregoland_core::js::JsObject::new();
    for k in names("undefFront") {
        o.set(&k, None);
    }
    for (k, v) in base.spread().iter() {
        o.set(k, Some(v.clone()));
    }
    for k in names("undefBack") {
        o.set(&k, None);
    }
    let mut out = aregoland_core::js::JsObject::new();
    for (k, v) in o.iter() {
        if let Some(v) = v {
            out.set(k, v.clone());
        }
    }
    (Jv::Obj(out).text(), o.keys().map(str::to_string).collect())
}

/// `[...snapshot.values()]` of the distributor: each entry's JSON text, in
/// the order (and member order) the pot's state lists them; no id, no entry.
pub fn snapshot(list_text: &str) -> Value {
    let Some(Jv::Arr(items)) = Jv::parse(list_text) else { panic!("no list: {list_text}") };
    let texts: Vec<Value> = items.iter().filter(|x| x.get("deviceId").is_some_and(Jv::truthy)).map(|x| Value::String(x.text())).collect();
    Value::String(Value::Array(texts).to_string())
}

/// The entries of a step (JSON text each, in the store's member order).
pub fn items_of(st: &Value) -> Vec<String> {
    st["items"].as_array().map(|a| a.iter().map(s).collect()).unwrap_or_default()
}

pub fn field(text: &str, k: &str) -> Value {
    serde_json::from_str::<Value>(text).unwrap()[k].clone()
}

impl Rig {
    pub fn ask(&self, part: &str, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::People, json!({ part: q }))
    }
    pub fn act(&mut self, part: &str, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::People, json!({ part: a }))
    }
    pub fn committed(&self, key: &str) -> Option<String> {
        self.store.get_committed(&LocalKey::known(key).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    pub fn seen(&self, key: &str) -> Option<String> {
        self.store.get(&LocalKey::known(key).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    pub fn raw(&self, key: &str, value: &Value) {
        let k = LocalKey::known(key).unwrap();
        self.store.raw_put(&k, value.as_str());
    }
    /// The steps every file knows; `true` = handled.
    pub fn common(&mut self, st: &Value) -> bool {
        match st["op"].as_str().unwrap() {
            "raw" => self.raw(&s(&st["key"]), &st["value"]),
            "full" => {
                let on = st["on"].as_bool().unwrap();
                self.store.full.store(on, Ordering::SeqCst);
                if !on {
                    // `resetLocalWriteState`: the shelf goes with the refusals.
                    self.store.shelf.lock().unwrap().clear();
                }
            }
            "identity" => self.me = opt_s(&st["deviceId"]),
            "roster" => {}
            _ => return false,
        }
        true
    }
    pub fn check_after(&self, file: &str, sc: &str, i: usize, st: &Value) {
        for (k, v) in st["after"]["store"].as_object().unwrap() {
            assert_eq!(self.committed(k).map(Value::String).unwrap_or(Value::Null), *v, "{file} {sc} step {i} ({}): store {k}", st["op"]);
        }
        let shelf = st["after"]["shelf"].as_object().unwrap();
        for k in st["after"]["store"].as_object().unwrap().keys() {
            let differs = self.seen(k) != self.committed(k);
            match shelf.get(k) {
                Some(v) => assert_eq!(self.seen(k).map(Value::String).unwrap_or(Value::Null), *v, "{file} {sc} step {i}: shelf {k}"),
                None => assert!(!differs, "{file} {sc} step {i}: {k} lies on the shelf"),
            }
        }
    }
}

pub fn ret_of(r: Result<Value, Value>) -> Value {
    match r {
        Ok(Value::Null) => Value::Null,
        Ok(v) => Value::String(v.to_string()),
        Err(t) => t,
    }
}

/// A question's answer that is already JSON text (or `null`).
pub fn ret_text(r: Result<Value, Value>) -> Value {
    match r {
        Ok(Value::String(t)) => Value::String(t),
        Ok(Value::Null) => Value::Null,
        Ok(v) => Value::String(v.to_string()),
        Err(t) => t,
    }
}

