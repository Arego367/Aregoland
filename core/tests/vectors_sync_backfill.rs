//! Card 4's part `sync`, the one-time backfill of a pot's stand (4928h),
//! against the web app's own run (`vectors/sync-backfill.json`, writer
//! `scripts/native-shared/vectors/sync-backfill.ts`): every run replayed
//! through the JSON face as `sync-backfill.ts` now drives it — whether it
//! runs (a marker only on the shelf does not count), how many entries go
//! (`slice(0, cap)`, 300 by default) and the marker — must announce what the
//! web announced, read the stand when the web read it and leave its marker.

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{families, KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/sync-backfill.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// Refused keys lie on a shelf (read through it, not committed) until a later write gets through.
#[derive(Default)]
struct Shelf {
    inner: MemoryStore,
    refused: Mutex<HashSet<String>>,
    shelf: Mutex<HashMap<String, (LocalKey, Vec<u8>)>>,
}

impl Store for Shelf {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        if let Some((_, v)) = self.shelf.lock().unwrap().get(key.name()) {
            return Ok(Some(v.clone()));
        }
        self.inner.get(key)
    }
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        let refused = self.refused.lock().unwrap().clone();
        if refused.contains(key.name()) {
            self.shelf.lock().unwrap().insert(key.name().into(), (key.clone(), value.to_vec()));
            return Err(StoreError::Backend("full".into()));
        }
        self.inner.put(key, value)?;
        let mut shelf = self.shelf.lock().unwrap();
        // The newer value is stored: its own older one leaves the shelf.
        shelf.remove(key.name());
        for (name, (k, v)) in std::mem::take(&mut *shelf) {
            if refused.contains(&name) {
                shelf.insert(name, (k, v));
            } else {
                self.inner.put(&k, &v)?;
            }
        }
        Ok(())
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

#[test]
fn every_backfill_as_the_web_ran_it() {
    let v = vectors();
    let store = Arc::new(Shelf::default());
    let now = Arc::new(AtomicI64::new(0));
    let n = now.clone();
    let m = RefCell::new(AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) }));
    let act = |a: Value| m.borrow_mut().act(Card::Account, json!({ "sync": a })).unwrap();
    let ask = |q: Value| m.borrow().query(Card::Account, json!({ "sync": q })).unwrap();
    // The writer's pots: id prefix and size.
    let pots: HashMap<&str, (&str, usize)> = [("ba", ("a", 305)), ("bb", ("b", 5)), ("bc", ("c", 2)), ("bd", ("d", 2)), ("be", ("e", 1))].into_iter().collect();
    let steps = v["steps"].as_array().unwrap();
    for (i, step) in steps.iter().enumerate() {
        let a: Value = serde_json::from_str(step["args"].as_str().unwrap()).unwrap();
        now.store(a["now"].as_i64().unwrap(), Ordering::SeqCst);
        let op = a["op"].as_str().unwrap();
        let at = format!("step {i} ({op})");
        let (mut sent, mut read): (Vec<String>, i64) = (vec![], 0);
        let mut marker = Value::Null;
        match op {
            "refuse" => *store.refused.lock().unwrap() = a["keys"].as_array().unwrap().iter().map(|k| k.as_str().unwrap().to_string()).collect(),
            "run" => {
                let pot = a["pot"].as_str().unwrap();
                if act(json!({ "op": "backfillStart", "pot": pot })) == json!(true) {
                    read += 1;
                    let (prefix, len) = pots.get(pot).copied().unwrap_or(("", 0));
                    let mut q = json!({ "q": "backfillTake", "len": len });
                    if let Some(cap) = a.get("cap") {
                        q["cap"] = cap.clone();
                    }
                    let take = ask(q).as_f64().unwrap() as usize;
                    // An unregistered pot announces nothing (`syncUpsert` says so).
                    if pots.contains_key(pot) {
                        sent = (0..take).map(|k| format!("{prefix}{k}")).collect();
                    }
                    act(json!({ "op": "backfillDone", "pot": pot }));
                }
                marker = json!(store.inner.get(&families::AREGOLAND_SYNC_BACKFILL_.key(pot)).unwrap().map(|b| String::from_utf8(b).unwrap()));
            }
            other => panic!("unknown op {other}"),
        }
        assert_eq!(json!(sent), step["sent"], "{at}: announced");
        assert_eq!(json!(read), step["read"], "{at}: stand read");
        assert_eq!(marker, step["marker"], "{at}: marker");
    }
}
