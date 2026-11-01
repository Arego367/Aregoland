//! 4226: the deletion notes skip the read of the stored text while the
//! store's stamp says it is unchanged — and never miss a change by another
//! hand, a wipe or a refused write. The store here stamps the way the web's
//! door does (`app-core.ts`): a text it handed out keeps its number.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{keys, KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::transport::sync::tombstones::Tombstones;

#[derive(Default)]
struct Stamping {
    inner: MemoryStore,
    seen: Mutex<HashMap<String, (Option<Vec<u8>>, u64)>>,
    next: AtomicU64,
    gets: AtomicU64,
    refuse: AtomicBool,
}

impl Stamping {
    fn gets(&self) -> u64 {
        self.gets.load(Ordering::Relaxed)
    }
    /// Another hand writes (a restore, a second core, a raw write).
    fn raw_put(&self, text: &str) {
        self.inner.put(&keys::AREGOLAND_SYNC_TOMBSTONES, text.as_bytes()).unwrap();
    }
}

impl Store for Stamping {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.gets.fetch_add(1, Ordering::Relaxed);
        self.inner.get(key)
    }
    fn stamp(&self, key: &LocalKey) -> Option<u64> {
        let now = self.inner.get(key).ok()?;
        let mut seen = self.seen.lock().unwrap();
        if let Some((text, n)) = seen.get(key.name()) {
            if *text == now {
                return Some(*n);
            }
        }
        let n = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        seen.insert(key.name().to_string(), (now, n));
        Some(n)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.refuse.load(Ordering::Relaxed) {
            return Err(StoreError::Backend("full".into()));
        }
        self.inner.put(key, value)
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

const NOW: i64 = 1_790_000_000_000;

fn setup() -> (Arc<Stamping>, Tombstones) {
    let store = Arc::new(Stamping::default());
    store.raw_put(&format!("{{\"contacts\":{{\"a\":{NOW}}}}}"));
    let dyn_store: Arc<dyn Store> = store.clone();
    (store.clone(), Tombstones::new(dyn_store))
}

#[test]
fn unchanged_stamp_reads_the_text_once() {
    let (store, tb) = setup();
    for _ in 0..500 {
        assert!(tb.is_resurrection("contacts", "a", (NOW - 1) as f64));
    }
    assert_eq!(store.gets(), 1, "one read for 500 queries");
    assert_eq!(tb.parses(), 1);
}

#[test]
fn another_hand_still_wins() {
    let (store, tb) = setup();
    assert!(tb.tombstoned_at("contacts", "a") > 0.0);
    store.raw_put(&format!("{{\"contacts\":{{\"b\":{NOW}}}}}"));
    assert_eq!(tb.tombstoned_at("contacts", "a"), 0.0, "the restored text is read");
    assert!(tb.tombstoned_at("contacts", "b") > 0.0);
    // A wipe as well.
    store.remove(&keys::AREGOLAND_SYNC_TOMBSTONES).unwrap();
    assert_eq!(tb.tombstoned_at("contacts", "b"), 0.0, "the wipe is read");
}

#[test]
fn own_write_then_one_compare() {
    let (store, tb) = setup();
    tb.mark("contacts", "c", NOW as f64, NOW).unwrap();
    let before = store.gets();
    for _ in 0..100 {
        assert!(tb.tombstoned_at("contacts", "c") > 0.0);
    }
    assert_eq!(store.gets() - before, 1, "one compare after the own write, then the stamp");
    assert_eq!(tb.parses(), 1, "the own write is not parsed again");
}

#[test]
fn refused_write_leaves_the_stored_text() {
    let (store, tb) = setup();
    assert!(tb.tombstoned_at("contacts", "a") > 0.0);
    store.refuse.store(true, Ordering::Relaxed);
    assert!(tb.mark("contacts", "c", NOW as f64, NOW).is_err());
    assert_eq!(tb.tombstoned_at("contacts", "c"), 0.0, "what the store holds wins");
}

#[test]
fn waiting_change_is_kept_while_unchanged_and_dropped_on_change() {
    let (store, tb) = setup();
    tb.write_later();
    tb.mark("contacts", "c", NOW as f64, NOW).unwrap();
    assert!(tb.waiting());
    assert!(tb.tombstoned_at("contacts", "c") > 0.0, "the waiting note is seen");
    store.raw_put("{}");
    assert_eq!(tb.tombstoned_at("contacts", "c"), 0.0, "another hand's text wins");
    assert!(!tb.waiting());
    assert!(!tb.flush().unwrap());
}
