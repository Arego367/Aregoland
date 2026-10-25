//! Shared setup of the vault's tests beside the entries (card 13, 3828): the
//! web's store door with its shelf (a refused write stays readable until a
//! write lands, P16; every landed write tries the shelf again, `retryShelf`), a set clock, and the JSON face of card 13 as the web's
//! adapters call it.
#![allow(dead_code)]

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

pub fn vectors(file: &str) -> Value {
    let p = format!("{}/../native/shared/generated/vectors/{file}", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

#[derive(Default)]
pub struct ShelfStore {
    pub inner: MemoryStore,
    pub shelf: Mutex<BTreeMap<String, Vec<u8>>>,
    pub refusing: AtomicBool,
}

impl Store for ShelfStore {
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
        if self.refusing.load(Ordering::SeqCst) {
            self.shelf.lock().unwrap().insert(key.name().to_string(), value.to_vec());
            return Err(StoreError::Backend("quota".into()));
        }
        let mut shelf = self.shelf.lock().unwrap();
        shelf.remove(key.name());
        self.inner.put(key, value)?;
        // `retryShelf`: a write went in, so the refused ones are tried again.
        for (name, v) in std::mem::take(&mut *shelf) {
            self.inner.put(&LocalKey::known(&name).expect("declared"), &v)?;
        }
        Ok(())
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.shelf.lock().unwrap().remove(key.name());
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

pub struct Rig {
    pub m: AppModel,
    pub store: Arc<ShelfStore>,
    pub now: Arc<AtomicI64>,
}

pub fn rig() -> Rig {
    let store = Arc::new(ShelfStore::default());
    let now = Arc::new(AtomicI64::new(0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now }
}

pub fn key(name: &str) -> LocalKey {
    LocalKey::known(name).expect("declared")
}

/// A vector value as the JSON text the adapter hands in.
pub fn t(v: &Value) -> String {
    v.as_str().map(|s| serde_json::to_string(s).unwrap()).unwrap_or_else(|| v.to_string())
}

impl Rig {
    pub fn act(&mut self, part: &str, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::Passwords, json!({ part: a }))
    }
    pub fn ask(&self, part: &str, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::Passwords, json!({ part: q }))
    }
    pub fn committed(&self, name: &str) -> Value {
        self.store.inner.get(&key(name)).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
    }
    pub fn set_raw(&self, name: &str, v: &Value) {
        match v.as_str() {
            None => self.store.inner.remove(&key(name)).unwrap(),
            Some(s) => self.store.inner.put(&key(name), s.as_bytes()).unwrap(),
        }
    }
    pub fn reset(&self, names: &[&str]) {
        for n in names {
            self.store.inner.remove(&key(n)).unwrap();
        }
        self.store.shelf.lock().unwrap().clear();
        self.store.refusing.store(false, Ordering::SeqCst);
    }
    pub fn at(&self, ms: i64) {
        self.now.store(ms, Ordering::SeqCst);
    }
    pub fn refuse(&self, on: bool) {
        self.store.refusing.store(on, Ordering::SeqCst);
    }
}

/// What the web made of a core error: a TypeError the code threw.
pub fn threw(r: &Result<Value, CoreError>) -> Option<Value> {
    match r {
        Err(CoreError::Format(m)) if m.starts_with("TypeError") => Some(json!({ "threw": "TypeError" })),
        _ => None,
    }
}

/// A record answer (text or `null`) as the vectors write it: `JSON.stringify(x ?? null)`.
pub fn text_or_null(v: &Value) -> Value {
    Value::String(v.as_str().map(str::to_string).unwrap_or_else(|| "null".into()))
}
