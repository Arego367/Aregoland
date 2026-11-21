//! Attacks on the one-time renames and clean-ups at the app's start (4928h,
//! card 4 part `legacy`). A full store tries to lose the guardians' approval
//! (the old key gone, the new one never written, 2117); a value only on the
//! shelf tries to count as written (2943); text that is no identity object
//! tries to get rewritten; the sweep tries to walk the store at every start;
//! the plan tries to name a key the app still reads. None of that may count.

use std::collections::{BTreeMap, HashSet};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{keys, KeyFamily, LocalKey};
use aregoland_core::store::{Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

#[derive(Default)]
struct Names {
    stored: Mutex<BTreeMap<String, String>>,
    refused: Mutex<HashSet<String>>,
    puts: AtomicU32,
}

impl Store for Names {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        Ok(self.stored.lock().unwrap().get(key.name()).cloned().map(String::into_bytes))
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        self.puts.fetch_add(1, Ordering::SeqCst);
        if self.refused.lock().unwrap().contains(key.name()) {
            return Err(StoreError::Backend("full".into()));
        }
        self.stored.lock().unwrap().insert(key.name().into(), String::from_utf8(value.to_vec()).unwrap());
        Ok(())
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.stored.lock().unwrap().remove(key.name());
        Ok(())
    }
    fn members(&self, _family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        Ok(vec![])
    }
}

fn rig() -> (AppModel, Arc<Names>) {
    let s = Arc::new(Names::default());
    (AppModel::new(Context { store: s.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) }), s)
}

fn act(m: &mut AppModel, a: Value) -> Value {
    m.act(Card::Account, json!({ "legacy": a })).unwrap()
}

#[test]
fn a_full_store_never_loses_the_approval() {
    let (mut m, s) = rig();
    s.refused.lock().unwrap().insert(keys::AREGOLAND_GUARDIAN_APPROVED.name().into());
    for _ in 0..3 {
        assert_eq!(act(&mut m, json!({ "op": "rename", "old": "[\"g1\"]", "refused": false }))["dropOld"], false);
    }
    assert!(s.stored.lock().unwrap().get(keys::AREGOLAND_GUARDIAN_APPROVED.name()).is_none());
}

#[test]
fn a_value_only_on_the_shelf_is_written_again() {
    let (mut m, s) = rig();
    // The read sees it (the shelf), but the store refuses that key: not "lies".
    s.stored.lock().unwrap().insert(keys::AREGOLAND_GUARDIAN_APPROVED.name().into(), "[\"shelf\"]".into());
    let d = act(&mut m, json!({ "op": "rename", "old": "[\"g1\"]", "refused": true }));
    assert_eq!(d["dropOld"], true);
    assert_eq!(s.stored.lock().unwrap()[keys::AREGOLAND_GUARDIAN_APPROVED.name()], "[\"g1\"]");
}

#[test]
fn no_identity_object_is_never_rewritten() {
    for raw in ["[{\"ist_kind\":true}]", "\"ist_kind\"", "5", "null", "true", "{\"ist_kind\":", "", "{\"is_child\":true}"] {
        let (mut m, s) = rig();
        s.stored.lock().unwrap().insert(keys::AREGOLAND_IDENTITY.name().into(), raw.into());
        act(&mut m, json!({ "op": "identity" }));
        assert_eq!(s.puts.load(Ordering::SeqCst), 0, "{raw}");
        assert_eq!(s.stored.lock().unwrap()[keys::AREGOLAND_IDENTITY.name()], raw);
    }
}

#[test]
fn the_sweep_runs_once() {
    let (mut m, s) = rig();
    let sweep = |m: &mut AppModel| m.query(Card::Account, json!({ "legacy": { "q": "sweep" } })).unwrap();
    assert_eq!(sweep(&mut m), true);
    s.refused.lock().unwrap().insert(keys::AREGOLAND_LEGACY_CHATBG_SWEPT.name().into());
    act(&mut m, json!({ "op": "swept" }));
    assert_eq!(sweep(&mut m), true, "a refused marker: it runs again");
    s.refused.lock().unwrap().clear();
    act(&mut m, json!({ "op": "swept" }));
    assert_eq!(sweep(&mut m), false);
}

#[test]
fn the_plan_names_no_key_the_app_reads() {
    let (m, _) = rig();
    let plan = m.query(Card::Account, json!({ "legacy": { "q": "plan" } })).unwrap();
    let mut named: Vec<&str> = plan["dropRaw"].as_array().unwrap().iter().chain(plan["dropDoor"].as_array().unwrap()).map(|v| v.as_str().unwrap()).collect();
    named.push(plan["renameFrom"].as_str().unwrap());
    for name in named {
        assert!(LocalKey::known(name).is_none(), "{name} is still declared — something reads it");
    }
    assert!(plan["sweepPrefix"].as_str().unwrap().ends_with('_'));
}
