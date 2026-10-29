//! Attacks on the own-device sync's outbox (3996d, card 2 rest part 7b). A
//! burst of own changes tries to rewrite the whole outbox on every change
//! (3718: 26M characters a minute); an account wiped while a write waits
//! tries to get the old list back; a store rewritten from outside is written
//! over by a stale list; a huge `vol` change tries to land in the store; an
//! over-long or broken stored list tries to grow past the cap or break the
//! reader; the same entity sent again tries to pile up. None of that may count.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

struct Counting {
    inner: MemoryStore,
    writes: AtomicI64,
}

impl Store for Counting {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if *key == keys::AREGOLAND_DEVICE_SYNC_OUTBOX {
            self.writes.fetch_add(1, Ordering::SeqCst);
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

fn rig() -> (AppModel, Arc<Counting>) {
    let store = Arc::new(Counting { inner: MemoryStore::new(), writes: AtomicI64::new(0) });
    let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_793_300_000_000) });
    (m, store)
}

fn act(m: &mut AppModel, a: Value) -> Value {
    m.act(Card::Account, json!({ "sync": a })).unwrap()
}

fn change(id: &str) -> String {
    format!(r#"{{"type":"sync_change","pot":"contacts","op":"upsert","id":"{id}","item":{{"id":"{id}"}}}}"#)
}

fn enqueue(m: &mut AppModel, ev: &str, id: &str) -> Value {
    act(m, json!({ "op": "outboxEnqueue", "event": ev, "id": id, "at": 1 }))
}

fn stored(s: &Counting) -> Option<Value> {
    s.inner.get(&keys::AREGOLAND_DEVICE_SYNC_OUTBOX).unwrap().map(|b| serde_json::from_slice(&b).unwrap())
}

#[test]
fn a_burst_of_changes_is_one_write() {
    let (mut m, s) = rig();
    enqueue(&mut m, &change("first"), "o0");
    assert_eq!(s.writes.load(Ordering::SeqCst), 1, "the first change into an empty outbox is written at once");
    for i in 0..1000 {
        let a = enqueue(&mut m, &change(&format!("c{i}")), &format!("o{}", i + 1));
        assert_eq!(a["wait"], json!(true));
    }
    assert_eq!(s.writes.load(Ordering::SeqCst), 1, "a thousand changes wait in memory");
    let seen = act(&mut m, json!({ "op": "outboxLoad" }));
    assert_eq!(serde_json::from_str::<Value>(seen["items"].as_str().unwrap()).unwrap().as_array().unwrap().len(), 200, "every read sees the waiting list, capped");
    act(&mut m, json!({ "op": "outboxFlush" }));
    assert_eq!(s.writes.load(Ordering::SeqCst), 2, "and go in one write");
    assert_eq!(stored(&s).unwrap().as_array().unwrap().len(), 200);
}

#[test]
fn a_wiped_account_never_gets_the_old_list_back() {
    let (mut m, s) = rig();
    enqueue(&mut m, &change("a"), "o1");
    enqueue(&mut m, &change("b"), "o2");
    s.inner.remove(&keys::AREGOLAND_DEVICE_SYNC_OUTBOX).unwrap(); // the account is wiped
    act(&mut m, json!({ "op": "outboxFlush" }));
    assert!(stored(&s).is_none(), "the waiting list of the old account is not written");
    let a = act(&mut m, json!({ "op": "outboxLoad" }));
    assert_eq!(a["items"], json!("[]"));
}

#[test]
fn a_store_rewritten_from_outside_wins() {
    let (mut m, s) = rig();
    enqueue(&mut m, &change("a"), "o1");
    enqueue(&mut m, &change("b"), "o2");
    let other = r#"[{"id":"x","key":"sync_change:contacts:x","event":{"type":"sync_change"},"queuedAt":5}]"#;
    s.inner.put(&keys::AREGOLAND_DEVICE_SYNC_OUTBOX, other.as_bytes()).unwrap();
    let a = act(&mut m, json!({ "op": "outboxLoad" }));
    assert_eq!(a["dropped"], json!(true), "the web is told to drop its timer");
    assert_eq!(a["items"], json!(other));
    act(&mut m, json!({ "op": "outboxFlush" }));
    assert_eq!(s.inner.get(&keys::AREGOLAND_DEVICE_SYNC_OUTBOX).unwrap().unwrap(), other.as_bytes());
}

#[test]
fn transient_and_huge_live_changes_never_wait() {
    let (mut m, s) = rig();
    let big = format!(r#"{{"type":"sync_change","pot":"chats","id":"m","vol":true,"bytes":"{}"}}"#, "A".repeat(5 << 20));
    assert_eq!(enqueue(&mut m, &big, "o1")["id"], Value::Null);
    for t in ["sync_state", "sync_state_request", "backup_manifest", "backup_manifest_request", "restore_offer", "restore_offer_request", "call_handled"] {
        assert_eq!(enqueue(&mut m, &format!(r#"{{"type":"{t}"}}"#), t)["id"], Value::Null, "{t}");
    }
    assert!(stored(&s).is_none());
    assert_eq!(s.writes.load(Ordering::SeqCst), 0);
}

#[test]
fn the_same_entity_does_not_pile_up() {
    let (mut m, _) = rig();
    for i in 0..50 {
        enqueue(&mut m, &change("same"), &format!("o{i}"));
    }
    let a = act(&mut m, json!({ "op": "outboxLoad" }));
    let items: Value = serde_json::from_str(a["items"].as_str().unwrap()).unwrap();
    assert_eq!(items.as_array().unwrap().len(), 1);
    assert_eq!(items[0]["id"], json!("o49"), "the newest stand replaces the older");
}

#[test]
fn over_long_and_broken_stored_lists_stay_bounded() {
    let (mut m, s) = rig();
    let many: Vec<Value> = (0..10_000).map(|i| json!({ "id": format!("x{i}"), "key": format!("k{i}"), "event": { "type": "t" }, "queuedAt": i })).collect();
    s.inner.put(&keys::AREGOLAND_DEVICE_SYNC_OUTBOX, Value::Array(many).to_string().as_bytes()).unwrap();
    enqueue(&mut m, &change("new"), "o-new");
    act(&mut m, json!({ "op": "outboxFlush" }));
    let kept = stored(&s).unwrap();
    assert_eq!(kept.as_array().unwrap().len(), 200, "the cap holds over a list that was too long");
    assert_eq!(kept[199]["id"], json!("o-new"));
    for bent in ["kaputt", "{}", "5", "null", "[1,null,{\"id\":\"a\"},{\"id\":5,\"key\":\"k\",\"event\":{}},{\"id\":\"c\",\"key\":\"k\",\"event\":0}]", &"[".repeat(50_000)] {
        s.inner.put(&keys::AREGOLAND_DEVICE_SYNC_OUTBOX, bent.as_bytes()).unwrap();
        let a = act(&mut m, json!({ "op": "outboxLoad" }));
        assert_eq!(a["items"], json!("[]"), "{}", &bent[..bent.len().min(40)]);
    }
}

#[test]
fn unchanged_reads_do_not_hand_the_list_out_again() {
    let (mut m, _) = rig();
    for i in 0..200 {
        enqueue(&mut m, &change(&format!("c{i}")), &format!("o{i}"));
    }
    let first = act(&mut m, json!({ "op": "outboxLoad" }));
    let gen = first["gen"].clone();
    assert!(first["items"].is_string());
    for _ in 0..100 {
        let again = act(&mut m, json!({ "op": "outboxLoad", "have": gen }));
        assert_eq!(again["same"], json!(true), "3660: nothing changed, nothing crosses");
        assert!(again.get("items").is_none());
    }
    enqueue(&mut m, &change("new"), "o-new");
    let after = act(&mut m, json!({ "op": "outboxLoad", "have": gen }));
    assert!(after["items"].is_string(), "a change is handed out at once");
    assert_ne!(after["gen"], gen);
}
