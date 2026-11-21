//! Card 4's part `legacy`, the one-time renames and clean-ups at the app's
//! start (4928h), against the web app's own run (`vectors/legacy-migration.json`,
//! writer `scripts/native-shared/vectors/legacy-migration.ts`): every stored
//! stand migrated through the JSON face as `legacy-storage-migration.ts` now
//! drives it — the plan's names, the approval's rename with its two guards,
//! the identity's members, the sweep and its marker, the dead keys — must leave
//! the store as the web left it. The store below refuses the keys the run
//! refused and keeps them on a shelf until a later write gets through, as
//! `local-store.ts` does; the platform's reads and removals by name act on it
//! directly, as the adapter's do.

use std::collections::{BTreeMap, HashSet};
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::store::{Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/legacy-migration.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// `localStorage` by name, with `local-store.ts`'s shelf and failure marks.
#[derive(Default)]
struct Names {
    stored: Mutex<BTreeMap<String, String>>,
    shelf: Mutex<BTreeMap<String, String>>,
    refused: Mutex<HashSet<String>>,
    failing: Mutex<HashSet<String>>,
}

impl Names {
    fn read(&self, name: &str) -> Option<String> {
        self.shelf.lock().unwrap().get(name).cloned().or_else(|| self.stored.lock().unwrap().get(name).cloned())
    }
    fn write(&self, name: &str, v: &str) -> bool {
        if self.refused.lock().unwrap().contains(name) {
            self.shelf.lock().unwrap().insert(name.into(), v.into());
            self.failing.lock().unwrap().insert(name.into());
            return false;
        }
        self.stored.lock().unwrap().insert(name.into(), v.into());
        self.failing.lock().unwrap().remove(name);
        let refused = self.refused.lock().unwrap().clone();
        let mut shelf = self.shelf.lock().unwrap();
        // The newer value is stored: its own older one leaves the shelf.
        shelf.remove(name);
        for (k, v) in std::mem::take(&mut *shelf) {
            if refused.contains(&k) {
                shelf.insert(k, v);
            } else {
                self.stored.lock().unwrap().insert(k.clone(), v);
                self.failing.lock().unwrap().remove(&k);
            }
        }
        true
    }
    /// `localStorage.removeItem`: the shelf stays.
    fn remove_raw(&self, name: &str) {
        self.stored.lock().unwrap().remove(name);
    }
    /// `dropLocal`: the shelf and the mark go too.
    fn drop_door(&self, name: &str) {
        self.stored.lock().unwrap().remove(name);
        self.shelf.lock().unwrap().remove(name);
        self.failing.lock().unwrap().remove(name);
    }
}

impl Store for Names {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        Ok(self.read(key.name()).map(String::into_bytes))
    }
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        Ok(self.stored.lock().unwrap().get(key.name()).cloned().map(String::into_bytes))
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.write(key.name(), std::str::from_utf8(value).unwrap()) { Ok(()) } else { Err(StoreError::Backend("full".into())) }
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.drop_door(key.name());
        Ok(())
    }
    fn members(&self, _family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        Ok(vec![])
    }
}

/// The adapter's run over one stand.
fn migrate(m: &mut AppModel, s: &Names) {
    let plan = m.query(Card::Account, json!({ "legacy": { "q": "plan" } })).unwrap();
    let from = plan["renameFrom"].as_str().unwrap();
    let to = plan["renameTo"].as_str().unwrap();
    let old = s.read(from);
    let refused = s.failing.lock().unwrap().contains(to);
    let d = m.act(Card::Account, json!({ "legacy": { "op": "rename", "old": old, "refused": refused } })).unwrap();
    if d["dropOld"] == json!(true) {
        s.remove_raw(from);
    }
    m.act(Card::Account, json!({ "legacy": { "op": "identity" } })).unwrap();
    if m.query(Card::Account, json!({ "legacy": { "q": "sweep" } })).unwrap() == json!(true) {
        let prefix = plan["sweepPrefix"].as_str().unwrap();
        let stale: Vec<String> = s.stored.lock().unwrap().keys().filter(|k| k.starts_with(prefix)).cloned().collect();
        for k in stale {
            s.remove_raw(&k);
        }
        m.act(Card::Account, json!({ "legacy": { "op": "swept" } })).unwrap();
    }
    for k in plan["dropRaw"].as_array().unwrap() {
        s.remove_raw(k.as_str().unwrap());
    }
    for k in plan["dropDoor"].as_array().unwrap() {
        s.drop_door(k.as_str().unwrap());
    }
}

#[test]
fn every_stand_migrated_as_the_web_left_it() {
    let v = vectors();
    let runs = v["runs"].as_array().unwrap();
    assert!(runs.len() >= 20);
    for run in runs {
        let name = run["name"].as_str().unwrap();
        let given = &run["given"];
        let s = Arc::new(Names::default());
        for (k, v) in given["store"].as_object().unwrap() {
            s.stored.lock().unwrap().insert(k.clone(), v.as_str().unwrap().into());
        }
        // A value the store refused earlier lies on the shelf only.
        if let Some(shelve) = given["shelve"].as_object() {
            for (k, v) in shelve {
                s.refused.lock().unwrap().insert(k.clone());
                s.write(k, v.as_str().unwrap());
            }
        }
        if let Some(r) = given["refuse"].as_array() {
            *s.refused.lock().unwrap() = r.iter().map(|k| k.as_str().unwrap().to_string()).collect();
        }
        let mut m = AppModel::new(Context { store: s.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
        migrate(&mut m, &s);
        let after: serde_json::Map<String, Value> = s.stored.lock().unwrap().iter().map(|(k, v)| (k.clone(), json!(v))).collect();
        assert_eq!(Value::Object(after), run["store"], "{name}");
    }
}
