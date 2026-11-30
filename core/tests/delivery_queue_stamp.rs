//! 5522: the delivery queue skips the copy of its stored text while the
//! store's stamp says it is unchanged — and never misses a change by another
//! hand, a wipe, a refused write or the waiting attempts (3672). The store
//! here stamps the way the web's door does (`app-core.ts`, 4226): a text it
//! handed out keeps its number.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;

use aregoland_core::doors::{keys, DeliveryKind, KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::transport::delivery::json::{get_str, Json};
use aregoland_core::transport::delivery::order::attempts_of;
use aregoland_core::transport::delivery::order::OrderQueue;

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
    fn raw_put(&self, text: &str) {
        self.inner.put(&keys::AREGOLAND_DELIVERY_QUEUE, text.as_bytes()).unwrap();
    }
    fn text(&self) -> Option<String> {
        self.inner.get(&keys::AREGOLAND_DELIVERY_QUEUE).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
}

impl Store for Stamping {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        if key.name() == keys::AREGOLAND_DELIVERY_QUEUE.name() {
            self.gets.fetch_add(1, Ordering::Relaxed);
        }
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

const NOW: i64 = 1_792_584_000_000;
const ME: &str = "AL-ME-0001";

fn one_order(target: &str, receipt: &str) -> String {
    format!("[{{\"id\":\"{target}:{receipt}\",\"target\":\"{target}\",\"receipt\":\"{receipt}\",\"family\":\"text\",\"order\":{{}},\"attempts\":{{}},\"queuedAt\":{NOW}}}]")
}

fn receipts(q: &mut OrderQueue, s: &dyn Store, target: &str) -> Vec<String> {
    q.load_orders(s, target).iter().filter_map(|o| get_str(o, "receipt").map(str::to_string)).collect()
}

#[test]
fn unchanged_stamp_copies_the_text_once() {
    let s = Stamping::default();
    s.raw_put(&one_order("AL-P-1", "r1"));
    let mut q = OrderQueue::new(ME);
    for _ in 0..500 {
        assert_eq!(receipts(&mut q, &s, "AL-P-1"), vec!["r1"]);
    }
    assert_eq!(s.gets(), 1, "one copy for 500 reads");
}

#[test]
fn another_hand_and_a_wipe_are_seen() {
    let s = Stamping::default();
    s.raw_put(&one_order("AL-P-1", "r1"));
    let mut q = OrderQueue::new(ME);
    assert_eq!(receipts(&mut q, &s, "AL-P-1"), vec!["r1"]);
    s.raw_put(&one_order("AL-P-1", "r2"));
    assert_eq!(receipts(&mut q, &s, "AL-P-1"), vec!["r2"]);
    s.inner.remove(&keys::AREGOLAND_DELIVERY_QUEUE).unwrap();
    assert!(receipts(&mut q, &s, "AL-P-1").is_empty());
}

#[test]
fn own_writes_are_read_back() {
    let s = Stamping::default();
    let mut q = OrderQueue::new(ME);
    assert!(q.enqueue(&s, "text", Some(DeliveryKind::Call), "AL-P-1", "r1", Json::Obj(vec![]), 0, NOW));
    assert_eq!(receipts(&mut q, &s, "AL-P-1"), vec!["r1"]);
    assert!(q.enqueue(&s, "text", Some(DeliveryKind::Call), "AL-P-1", "r2", Json::Obj(vec![]), 0, NOW + 1));
    assert_eq!(receipts(&mut q, &s, "AL-P-1"), vec!["r1", "r2"]);
    q.remove(&s, "AL-P-1", &["r1".into()]);
    assert_eq!(receipts(&mut q, &s, "AL-P-1"), vec!["r2"]);
    // A refused write: the store keeps the old list and so does every read.
    s.refuse.store(true, Ordering::Relaxed);
    q.remove(&s, "AL-P-1", &["r2".into()]);
    assert_eq!(receipts(&mut q, &s, "AL-P-1"), vec!["r2"]);
}

#[test]
fn waiting_attempts_answer_and_yield_to_another_hand() {
    let s = Stamping::default();
    let mut q = OrderQueue::new(ME);
    assert!(q.enqueue(&s, "text", Some(DeliveryKind::Call), "AL-P-1", "r1", Json::Obj(vec![]), 0, NOW));
    let before = s.text();
    assert_eq!(q.note_attempt(&s, "AL-P-1", "r1", NOW), 1);
    assert_eq!(s.text(), before, "the counter waits");
    let gets = s.gets();
    for _ in 0..100 {
        let o = q.load_orders(&s, "AL-P-1");
        assert_eq!(o.len(), 1);
    }
    assert!(s.gets() <= gets + 1, "the waiting list is answered without a copy each time");
    assert_eq!(attempts_of(&q.load_orders(&s, "AL-P-1")[0]), 1);
    assert_eq!(q.note_attempt(&s, "AL-P-1", "r1", NOW + 1), 2);
    // Another hand writes while the counter waits: the store wins.
    s.raw_put(&one_order("AL-P-1", "rX"));
    assert_eq!(receipts(&mut q, &s, "AL-P-1"), vec!["rX"]);
}
