//! Attacks on the one-time backfill (4928h, card 4 part `sync`). A marker that
//! only lies on the store's shelf tries to count as set, so a pot's stand
//! never reaches the siblings (1655); a cap tries to announce more than the
//! pot holds or a negative number. None of that may count.

use std::sync::Arc;

use aregoland_core::doors::{families, KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

/// Every value reads back, but nothing is committed (all of it on the shelf).
#[derive(Default)]
struct ShelfOnly {
    inner: MemoryStore,
}

impl Store for ShelfOnly {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn get_committed(&self, _key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        Ok(None)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        self.inner.put(key, value)?;
        Err(StoreError::Backend("full".into()))
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

fn model(store: Arc<dyn Store>) -> AppModel {
    AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_000) })
}

fn start(m: &mut AppModel, pot: &str) -> Value {
    m.act(Card::Account, json!({ "sync": { "op": "backfillStart", "pot": pot } })).unwrap()
}

#[test]
fn a_marker_only_on_the_shelf_does_not_count() {
    let s = Arc::new(ShelfOnly::default());
    let mut m = model(s.clone());
    for _ in 0..3 {
        assert_eq!(start(&mut m, "p"), true);
        m.act(Card::Account, json!({ "sync": { "op": "backfillDone", "pot": "p" } })).unwrap();
        assert!(s.inner.get(&families::AREGOLAND_SYNC_BACKFILL_.key("p")).unwrap().is_some(), "it reads back");
    }
    // A stored marker does hold it.
    let s = Arc::new(MemoryStore::new());
    let mut m = model(s.clone());
    m.act(Card::Account, json!({ "sync": { "op": "backfillDone", "pot": "p" } })).unwrap();
    assert_eq!(start(&mut m, "p"), false);
    assert_eq!(start(&mut m, "q"), true, "per pot");
}

#[test]
fn no_cap_takes_more_than_the_pot_or_less_than_nothing() {
    let m = model(Arc::new(MemoryStore::new()));
    let take = |cap: Value, len: u32| m.query(Card::Account, json!({ "sync": { "q": "backfillTake", "cap": cap, "len": len } })).unwrap().as_f64().unwrap();
    for (cap, len, want) in [(json!(1e9), 7, 7.0), (json!(-1e9), 7, 0.0), (json!("NaN"), 7, 0.0), (json!("Infinity"), 7, 7.0), (json!("-Infinity"), 7, 0.0), (json!(2.9), 7, 2.0), (json!(-2.5), 7, 5.0), (json!(null), 400, 300.0)] {
        assert_eq!(take(cap.clone(), len), want, "{cap} of {len}");
    }
}
