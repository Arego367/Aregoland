//! Attacks on the own-device sync's records (3996b, card 2 rest part 7). A
//! sibling with a wrong (or bent) clock sends deletion notes from far in the
//! future, so a re-created entry would stay deleted for good; it sends notes
//! for pots of another area; a relay replays an opened envelope after a
//! restart, under another `ob`; a flood of unreadable frames tries to write
//! the store on every frame; over-long stored lists and deeply nested events
//! try to blow the memory or the stack; a removed device's failure tries to
//! stick forever. None of that may count.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_793_275_200_000; // 2026-10-29T12:00:00Z
const YEAR: i64 = 365 * 24 * 60 * 60_000;

/// A store that counts its writes (a flood must not turn into one write per frame).
struct Counting {
    inner: MemoryStore,
    puts: AtomicI64,
}

impl Store for Counting {
    fn get(&self, key: &aregoland_core::doors::LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &aregoland_core::doors::LocalKey, value: &[u8]) -> Result<(), StoreError> {
        self.puts.fetch_add(1, Ordering::SeqCst);
        self.inner.put(key, value)
    }
    fn remove(&self, key: &aregoland_core::doors::LocalKey) -> Result<(), StoreError> {
        self.inner.remove(key)
    }
    fn members(&self, family: &aregoland_core::doors::KeyFamily) -> Result<Vec<aregoland_core::doors::LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

struct Rig {
    m: AppModel,
    store: Arc<Counting>,
    now: Arc<AtomicI64>,
}

fn rig() -> Rig {
    let store = Arc::new(Counting { inner: MemoryStore::new(), puts: AtomicI64::new(0) });
    let now = Arc::new(AtomicI64::new(NOW));
    let n = now.clone();
    let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) });
    Rig { m, store, now }
}

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Account, json!({ "sync": q })).unwrap()
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Account, json!({ "sync": a })).unwrap()
    }
    fn raw(&self, k: &aregoland_core::doors::LocalKey) -> Option<String> {
        self.store.get(k).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
}

#[test]
fn a_deletion_note_from_the_future_is_clamped_to_now() {
    let mut r = rig();
    let incoming = json!({ "contacts": { "c1": NOW + YEAR, "c2": NOW + 4 * 60_000 } }).to_string();
    let effective: Value = serde_json::from_str(r.act(json!({ "op": "merge", "incoming": incoming })).as_str().unwrap()).unwrap();
    assert_eq!(effective["contacts"]["c1"], json!(NOW), "a year ahead counts as now");
    assert_eq!(effective["contacts"]["c2"], json!(NOW + 4 * 60_000), "inside the five minutes it stays");
    // The entry made anew a minute later lives: the note is not younger.
    assert_eq!(r.ask(json!({ "q": "resurrection", "pot": "contacts", "id": "c1", "ts": NOW + 60_000 })), json!(false));
    // An event from the future is pulled back the same way, also deep inside.
    // As text: the member order is the sender's (serde's `json!` would sort it).
    let event = r#"{"type":"sync_change","ts":"2099-01-01T00:00:00.000Z","item":{"updatedAt":"2099-01-01T00:00:00.000Z","list":[{"ts":"2099-01-01T00:00:00.000Z"}]}}"#;
    let out = r.ask(json!({ "q": "clampPaths", "value": event }));
    assert_eq!(out["paths"], json!([["ts"], ["item", "updatedAt"], ["item", "list", 0, "ts"]]));
    assert_eq!(out["now"], json!("2026-10-29T12:00:00.000Z"));
}

#[test]
fn notes_for_another_area_are_dropped() {
    let mut r = rig();
    let incoming = json!({ "contacts": { "c1": NOW }, "cal_event": { "e1": NOW } }).to_string();
    let effective = r.act(json!({ "op": "merge", "incoming": incoming, "allowed": ["cal_event"] }));
    assert_eq!(effective, json!(json!({ "cal_event": { "e1": NOW } }).to_string()));
    assert_eq!(r.ask(json!({ "q": "tombstonedAt", "pot": "contacts", "id": "c1" })), json!(0));
    // Not an object at all: nothing is taken, nothing is written.
    for bent in ["5", "\"x\"", "null", "[1,2]", "kaputt"] {
        let before = r.raw(&keys::AREGOLAND_SYNC_TOMBSTONES);
        r.act(json!({ "op": "merge", "incoming": bent }));
        assert_eq!(r.raw(&keys::AREGOLAND_SYNC_TOMBSTONES), before, "{bent}");
    }
}

#[test]
fn a_replayed_envelope_is_known_after_a_restart_under_its_first_ob() {
    let mut r = rig();
    r.act(json!({ "op": "remember", "id": "env-1", "ob": "ob-1", "sealed": true }));
    r.act(json!({ "op": "flushSeen" }));
    // The page is reloaded: a new manager.
    r.act(json!({ "op": "forget" }));
    let first = r.ask(json!({ "q": "seen", "id": "env-1" }));
    assert_eq!(first, json!({ "ob": "ob-1", "sealed": true, "at": NOW }), "the receipt goes only for the first ob");
    // A replay can not move the first copy's `ob` by being remembered again
    // without having been opened: only an opened envelope is remembered, and
    // the adapter asks before it opens.
    assert_eq!(r.ask(json!({ "q": "seen", "id": "env-2" })), Value::Null);
}

#[test]
fn a_flood_of_unreadable_frames_writes_once_a_minute() {
    let mut r = rig();
    let sender = "aaaaaaaaaaaaaaaaaaaaaaaa";
    let before = r.store.puts.load(Ordering::SeqCst);
    for i in 0..1000 {
        r.now.store(NOW + i * 10, Ordering::SeqCst); // 10 s of frames
        r.act(json!({ "op": "fail", "sender": sender }));
    }
    assert_eq!(r.store.puts.load(Ordering::SeqCst) - before, 1, "stored once, then braked");
    r.now.store(NOW + 70_000, Ordering::SeqCst);
    assert_eq!(r.act(json!({ "op": "fail", "sender": sender }))["stored"], json!("touched"));
    // Two failures do not prove anything; a success in between starts again.
    let other = "bbbbbbbbbbbbbbbbbbbbbbbb";
    r.act(json!({ "op": "fail", "sender": other }));
    r.act(json!({ "op": "fail", "sender": other }));
    r.act(json!({ "op": "heal", "sender": other }));
    assert_eq!(r.act(json!({ "op": "fail", "sender": other }))["stored"], json!("no"));
}

#[test]
fn a_removed_devices_failure_does_not_stick() {
    let mut r = rig();
    let gone = "cccccccccccccccccccccccc";
    for _ in 0..3 {
        r.act(json!({ "op": "fail", "sender": gone }));
    }
    assert!(r.ask(json!({ "q": "failure" })).is_object());
    let me = "0123456789abcdef01234567";
    let done = r.act(json!({ "op": "reconcile", "me": me, "known": [gone], "allowed": [me] }));
    assert_eq!(done, json!({ "known": [], "changed": true, "brokenChanged": true }));
    assert_eq!(r.ask(json!({ "q": "failure" })), Value::Null);
    assert!(r.raw(&keys::AREGOLAND_DEVICE_SYNC_BROKEN).is_none(), "the key goes with the last entry");
    // This device itself is never dropped from what it keeps, nor added.
    let done = r.act(json!({ "op": "reconcile", "me": me, "known": [me], "allowed": [] }));
    assert_eq!(done["known"], json!([me]));
}

#[test]
fn over_long_stored_lists_stay_bounded() {
    let mut r = rig();
    let rows: Vec<Value> = (0..100_000).map(|i| json!([format!("r{i}"), "=", 1, i])).collect();
    r.store.put(&keys::AREGOLAND_DEVICE_SYNC_SEEN, Value::Array(rows).to_string().as_bytes()).unwrap();
    assert_eq!(r.ask(json!({ "q": "seen", "id": "r97999" })), Value::Null, "the oldest are out");
    assert!(r.ask(json!({ "q": "seen", "id": "r98000" })).is_object());
    r.act(json!({ "op": "flushSeen" }));
    let kept: Value = serde_json::from_str(&r.raw(&keys::AREGOLAND_DEVICE_SYNC_SEEN).unwrap()).unwrap();
    assert_eq!(kept.as_array().unwrap().len(), 2000);
    let peers: Vec<String> = (0..10_000).map(|i| format!("p{i}")).collect();
    r.store.put(&keys::AREGOLAND_DEVICE_SYNC_SEALED_PEERS, json!(peers).to_string().as_bytes()).unwrap();
    r.act(json!({ "op": "forget" }));
    r.act(json!({ "op": "noteSealed", "id": "new" }));
    let kept: Value = serde_json::from_str(&r.raw(&keys::AREGOLAND_DEVICE_SYNC_SEALED_PEERS).unwrap()).unwrap();
    assert_eq!(kept.as_array().unwrap().len(), 64);
    // Ten thousand delivery notes: the sweep keeps the newest 1,500.
    let notes: serde_json::Map<String, Value> = (0..10_000).map(|i| (format!("d{i}"), json!(NOW - 1_000_000 + i))).collect();
    r.store.put(&keys::AREGOLAND_SYNC_TOMBSTONES, json!({ "delivery_order": notes }).to_string().as_bytes()).unwrap();
    r.act(json!({ "op": "mark", "pot": "contacts", "id": "x" }));
    let stored: Value = serde_json::from_str(&r.raw(&keys::AREGOLAND_SYNC_TOMBSTONES).unwrap()).unwrap();
    assert_eq!(stored["delivery_order"].as_object().unwrap().len(), 1500);
}

#[test]
fn a_deeply_nested_event_is_walked_six_levels_only() {
    let r = rig();
    // Five thousand levels: the card reads its own JSON.
    let text = format!("{}{}{}", "{\"a\":".repeat(5_000), "{\"ts\":\"2099-01-01T00:00:00.000Z\"}", "}".repeat(5_000));
    let out = r.m.query(Card::Account, json!({ "sync": { "q": "clampPaths", "value": text } }));
    match out {
        Ok(o) => assert_eq!(o["paths"], json!([]), "too deep to be clamped, and no overflow"),
        Err(_) => {} // refused as unreadable — no overflow either
    }
    let shallow = json!({ "a": { "b": { "c": { "d": { "e": { "f": { "ts": "2099-01-01T00:00:00.000Z" } } } } } } });
    assert_eq!(r.ask(json!({ "q": "clampPaths", "value": shallow.to_string() }))["paths"], json!([["a", "b", "c", "d", "e", "f", "ts"]]));
    let seven = json!({ "z": shallow });
    assert_eq!(r.ask(json!({ "q": "clampPaths", "value": seven.to_string() }))["paths"], json!([]));
}
