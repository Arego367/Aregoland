//! Attacks on the sync engine's change history (4928c, card 4 part `sync`).
//! A sibling with a clock far ahead sends change times from the future, so
//! its entries would count as new at every reconnect choice; a flood of
//! changes tries to grow the rows and the condensed store without end and to
//! write the whole history at every change; broken or hostile stored text
//! (no JSON, rows without numbers, deep nesting, giant base-36 hours) tries
//! to crash the engine or bend its numbers; an account wiped under the page
//! tries to get its old rows written back for the next account; a late,
//! smaller answer tries to lower a sibling's watermark so this device fetches
//! everything again and again. None of that may count.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_793_275_200_000; // 2026-10-29T12:00:00Z
const YEAR: i64 = 365 * 24 * 60 * 60_000;

/// A store that counts the history's writes (rows and condensed times apart).
struct Counting {
    inner: MemoryStore,
    puts: AtomicI64,
    condensed_puts: AtomicI64,
}

impl Store for Counting {
    fn get(&self, key: &aregoland_core::doors::LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &aregoland_core::doors::LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if key.name() == keys::AREGOLAND_SYNC_HISTORY_V1.name() {
            self.puts.fetch_add(1, Ordering::SeqCst);
        }
        if key.name() == keys::AREGOLAND_SYNC_HISTORY_CONDENSED.name() {
            self.condensed_puts.fetch_add(1, Ordering::SeqCst);
        }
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
    m: std::cell::RefCell<AppModel>,
    store: Arc<Counting>,
    now: Arc<AtomicI64>,
}

fn rig() -> Rig {
    let store = Arc::new(Counting { inner: MemoryStore::new(), puts: AtomicI64::new(0), condensed_puts: AtomicI64::new(0) });
    let now = Arc::new(AtomicI64::new(NOW));
    let n = now.clone();
    let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) });
    Rig { m: std::cell::RefCell::new(m), store, now }
}

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.borrow().query(Card::Account, json!({ "sync": q })).unwrap()
    }
    fn act(&self, a: Value) -> Value {
        self.m.borrow_mut().act(Card::Account, json!({ "sync": a })).unwrap()
    }
    fn record(&self, id: &str, changed: Option<Value>) -> Value {
        let mut a = json!({ "op": "historyRecord", "pot": "p", "id": id, "origin": "Tablet" });
        if let Some(c) = changed {
            a["changed"] = c;
        }
        self.act(a)
    }
    fn changed_at(&self, id: &str) -> f64 {
        self.ask(json!({ "q": "changedAt", "pot": "p", "id": id })).as_f64().unwrap()
    }
    fn text(&self, key: &aregoland_core::doors::LocalKey) -> Option<String> {
        self.store.get(key).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn put(&self, key: &aregoland_core::doors::LocalKey, text: &str) {
        self.store.inner.put(key, text.as_bytes()).unwrap();
    }
}

#[test]
fn a_change_time_from_the_future_is_never_later_than_its_row() {
    let r = rig();
    r.record("far", Some(json!(NOW + 10 * YEAR)));
    r.record("near", Some(json!(NOW + 60_000)));
    // Clamped to the receive time, and never after the row's own sequence.
    let h = r.ask(json!({ "q": "historySince", "since": 0 }));
    for row in h["rows"].as_array().unwrap() {
        assert!(row["c"].as_f64().unwrap() <= h["seq"].as_f64().unwrap(), "{row}");
    }
    assert!(r.changed_at("far") <= NOW as f64 + 1.0);
    // Not a number, not finite, no number at all: the row's own time.
    for (id, c) in [("s", json!("2099-01-01")), ("o", json!({ "a": 1 })), ("b", json!(true)), ("n", json!(null))] {
        r.record(id, Some(c));
        assert!(r.changed_at(id) >= NOW as f64, "{id}");
    }
}

#[test]
fn a_flood_stays_inside_both_caps_and_writes_only_when_flushed() {
    let r = rig();
    let mut arms = 0;
    for i in 0..25_000 {
        if i % 1000 == 0 {
            r.now.fetch_add(3_600_000, Ordering::SeqCst);
        }
        if r.record(&format!("e{i}"), None)["arm"] == json!(true) {
            arms += 1;
        }
    }
    // One timer for the whole burst, and not a single write of the rows yet.
    assert_eq!(arms, 1);
    assert_eq!(r.store.puts.load(Ordering::SeqCst), 0);
    r.act(json!({ "op": "historyFlush" }));
    assert_eq!(r.store.puts.load(Ordering::SeqCst), 1);
    let h: Value = serde_json::from_str(&r.text(&keys::AREGOLAND_SYNC_HISTORY_V1).unwrap()).unwrap();
    assert!(h["entries"].as_object().unwrap().len() <= 4000);
    let c: Value = serde_json::from_str(&r.text(&keys::AREGOLAND_SYNC_HISTORY_CONDENSED).unwrap()).unwrap();
    assert!(c["at"].as_object().unwrap().len() <= 20_000);
    // What fell out of the condensed store lifted the floor: still an upper bound.
    assert!(c["floor"].as_f64().unwrap() > 0.0);
    // An entry long gone is never older than it was: its time is an upper bound.
    assert!(r.changed_at("e0") >= NOW as f64);
}

#[test]
fn broken_stored_text_starts_fresh_and_never_panics() {
    let nested = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
    let cases = [
        "not json".to_string(),
        "null".to_string(),
        "[]".to_string(),
        r#"{"seq":"1","start":1,"entries":{}}"#.to_string(),
        r#"{"seq":1,"start":1,"entries":0}"#.to_string(),
        r#"{"seq":1,"start":1,"entries":[1,2]}"#.to_string(),
        r#"{"seq":1,"start":1,"entries":{"p\u0000a":5}}"#.to_string(),
        r#"{"seq":1,"start":1,"entries":{"p\u0000a":{"s":"x"}}}"#.to_string(),
        r#"{"seq":1,"start":1,"entries":{"p\u0000a":{"s":1,"c":"x"}}}"#.to_string(),
        r#"{"seq":1,"start":1,"entries":{"p\u0000a":{"s":1,"d":[]}}}"#.to_string(),
        format!(r#"{{"seq":1,"start":1,"entries":{{"p\u0000a":{{"s":1,"x":{nested}}}}}}}"#),
    ];
    for text in cases {
        let r = rig();
        r.put(&keys::AREGOLAND_SYNC_HISTORY_V1, &text);
        let h = r.ask(json!({ "q": "historySince", "since": null }));
        assert_eq!(h["seq"], json!(NOW), "{}", &text[..text.len().min(80)]);
        assert_eq!(r.changed_at("a"), NOW as f64);
    }
    for text in ["not json", r#"{"at":[1],"floor":0}"#, r#"{"at":{},"floor":"0"}"#, r#"{"at":{"x":"zzzzzzzzzzzzzzzzzzzzzzzzzzzz"},"floor":0}"#] {
        let r = rig();
        r.put(&keys::AREGOLAND_SYNC_HISTORY_CONDENSED, text);
        let _ = r.changed_at("a");
        r.record("a", None);
    }
}

#[test]
fn a_giant_condensed_hour_does_not_bend_the_cut() {
    let r = rig();
    // 3,999 rows and a condensed store full of the same hostile hour.
    let mut entries = serde_json::Map::new();
    for i in 0..4000 {
        entries.insert(format!("p\u{0}r{i}"), json!({ "s": i, "o": "x", "c": i }));
    }
    r.put(&keys::AREGOLAND_SYNC_HISTORY_V1, &json!({ "seq": 5000, "start": 0, "base": 0, "entries": entries }).to_string());
    let mut at = serde_json::Map::new();
    for i in 0..20_000 {
        at.insert(format!("h{i}"), json!("zzzzzzzzzzzzzzzzzzzzzzzz"));
    }
    r.put(&keys::AREGOLAND_SYNC_HISTORY_CONDENSED, &json!({ "at": at, "floor": 0 }).to_string());
    r.record("new", None);
    r.act(json!({ "op": "historyFlush" }));
    let c: Value = serde_json::from_str(&r.text(&keys::AREGOLAND_SYNC_HISTORY_CONDENSED).unwrap()).unwrap();
    assert!(c["at"].as_object().unwrap().len() <= 20_000);
    // The dropped rows' honest hours are the oldest: they leave first.
    assert_eq!(c["floor"], json!(3_600_000));
}

/// 5749: a boot catch-up stands thousands of rows again, each taking its
/// condensed trace away; the ~330 KB condensed text must not be rewritten
/// per row — once per flush, and not at all while nothing changed.
#[test]
fn a_burst_writes_the_condensed_times_once_per_flush() {
    let r = rig();
    let mut at = serde_json::Map::new();
    let ids: Vec<String> = (0..2000).map(|i| format!("back{i}")).collect();
    for id in &ids {
        let hash = aregoland_core::transport::sync::history::condensed_hash(&format!("p\u{0}{id}"));
        at.insert(hash, json!("1"));
    }
    for i in 0..18_000 {
        at.insert(format!("o{i}"), json!("1"));
    }
    r.put(&keys::AREGOLAND_SYNC_HISTORY_CONDENSED, &json!({ "at": at, "floor": 0 }).to_string());
    // Every row stands again: every one takes its trace away.
    for id in &ids {
        r.record(id, None);
    }
    assert_eq!(r.store.condensed_puts.load(Ordering::SeqCst), 0);
    // A cut in the same burst adds traces: still no write before the flush.
    for i in 0..2500 {
        r.record(&format!("new{i}"), None);
    }
    assert_eq!(r.store.condensed_puts.load(Ordering::SeqCst), 0);
    r.act(json!({ "op": "historyFlush" }));
    assert_eq!(r.store.condensed_puts.load(Ordering::SeqCst), 1);
    let c: Value = serde_json::from_str(&r.text(&keys::AREGOLAND_SYNC_HISTORY_CONDENSED).unwrap()).unwrap();
    let at = c["at"].as_object().unwrap();
    assert!(at.len() <= 20_000);
    // The rows still standing took their traces away in the written text too.
    assert!(!at.contains_key(&aregoland_core::transport::sync::history::condensed_hash("p\u{0}back1999")));
    // Nothing changed since: the next flush leaves the text alone.
    r.act(json!({ "op": "historyFlush" }));
    assert_eq!(r.store.condensed_puts.load(Ordering::SeqCst), 1);
}

/// 5749: the condensed times wait for the flush now — a wiped store must not
/// get them back either, whether their own key or the rows' key went.
#[test]
fn a_wiped_store_does_not_get_the_old_condensed_times_back() {
    for wipe_rows in [false, true] {
        let r = rig();
        r.put(&keys::AREGOLAND_SYNC_HISTORY_CONDENSED, &json!({ "at": { "old-trace": "1" }, "floor": 0 }).to_string());
        r.record("first", None);
        r.act(json!({ "op": "historyFlush" }));
        // A cut marks traces, then the account goes under the page.
        for i in 0..4001 {
            r.record(&format!("e{i}"), None);
        }
        r.store.remove(&keys::AREGOLAND_SYNC_HISTORY_CONDENSED).unwrap();
        if wipe_rows {
            r.store.remove(&keys::AREGOLAND_SYNC_HISTORY_V1).unwrap();
        }
        r.act(json!({ "op": "historyFlush" }));
        assert_eq!(r.text(&keys::AREGOLAND_SYNC_HISTORY_CONDENSED), None, "wipe_rows {wipe_rows}");
    }
}

#[test]
fn a_wiped_store_does_not_get_the_old_rows_back() {
    let r = rig();
    r.record("secret-of-the-old-account", None);
    r.act(json!({ "op": "historyFlush" }));
    assert!(r.text(&keys::AREGOLAND_SYNC_HISTORY_V1).unwrap().contains("secret-of-the-old-account"));
    r.record("another", None);
    r.store.remove(&keys::AREGOLAND_SYNC_HISTORY_V1).unwrap();
    r.act(json!({ "op": "historyFlush" }));
    assert_eq!(r.text(&keys::AREGOLAND_SYNC_HISTORY_V1), None);
    // The next account starts from nothing.
    r.record("new-account", None);
    r.act(json!({ "op": "historyFlush" }));
    let text = r.text(&keys::AREGOLAND_SYNC_HISTORY_V1).unwrap();
    assert!(!text.contains("secret-of-the-old-account") && !text.contains("another"), "{text}");
}

#[test]
fn a_late_smaller_answer_never_lowers_a_watermark() {
    let r = rig();
    r.act(json!({ "op": "peerSeqRaise", "peer": "dev1", "seq": 900 }));
    for seq in [800.0, 0.0, -1e300, 899.999] {
        r.act(json!({ "op": "peerSeqRaise", "peer": "dev1", "seq": seq }));
        assert_eq!(r.ask(json!({ "q": "peerSeq", "peer": "dev1" })), json!(900));
    }
    // Hostile stored text: read as JavaScript reads it, never a crash.
    for text in ["not json", "[1,2]", "7", r#"{"dev1":{"a":1}}"#, r#"{"dev1":"1e400"}"#] {
        r.put(&keys::AREGOLAND_SYNC_PEER_SEQ, text);
        let _ = r.ask(json!({ "q": "peerSeq", "peer": "dev1" }));
        r.act(json!({ "op": "peerSeqRaise", "peer": "dev1", "seq": 5 }));
    }
    r.act(json!({ "op": "peerSeqDrop" }));
    assert_eq!(r.text(&keys::AREGOLAND_SYNC_PEER_SEQ), None);
}
