//! Attacks on what this device says about its own changes (4928g, card 4
//! part `sync`). A hidden identity's entry or removal tries to leave the
//! device (3301 H5b); a resend tries to bring a deleted entry back; a value
//! whose stamp cannot be written tries to travel without one, so the older
//! (looser) stand of a sibling wins (1409b, P16); a sibling's older value
//! tries to overwrite a newer one, or any value one whose own stamp is
//! refused; a removal time beyond the calendar tries to mark a note that
//! wins every later edit; a bulk change tries to announce an entry a
//! deletion note covers; a loop of calls on an unregistered pot tries to
//! flood the console. None of that may count.

use std::cell::RefCell;
use std::collections::HashSet;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{keys, KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_793_275_200_000;
const STAMP: &str = "aregoland_sync_at_av";

/// A store that refuses the named keys outright (no shelf: the write is lost).
struct Refusing {
    inner: MemoryStore,
    refused: Mutex<HashSet<String>>,
}

impl Store for Refusing {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.refused.lock().unwrap().contains(key.name()) {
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

struct Rig {
    m: RefCell<AppModel>,
    store: Arc<Refusing>,
    now: Arc<AtomicI64>,
}

fn rig() -> Rig {
    let store = Arc::new(Refusing { inner: MemoryStore::new(), refused: Mutex::new(HashSet::new()) });
    let now = Arc::new(AtomicI64::new(NOW));
    let n = now.clone();
    Rig { m: RefCell::new(AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) })), store, now }
}

impl Rig {
    fn act(&self, a: Value) -> Value {
        self.m.borrow_mut().act(Card::Account, json!({ "sync": a })).unwrap()
    }
    fn ask(&self, q: Value) -> Value {
        self.m.borrow().query(Card::Account, json!({ "sync": q })).unwrap()
    }
    fn note(&self, pot: &str, id: &str) -> f64 {
        self.ask(json!({ "q": "tombstonedAt", "pot": pot, "id": id })).as_f64().unwrap()
    }
    fn upsert(&self, id: &str, hidden: bool, resend: bool) -> Value {
        self.act(json!({ "op": "upsert", "pot": "p", "id": id, "stamp": "", "hidden": hidden, "vol": false, "origin": "Ich", "resend": resend }))
    }
    fn stamp(&self) -> Option<String> {
        self.store.inner.get(&LocalKey::known(STAMP).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
}

#[test]
fn a_hidden_identitys_entry_and_removal_never_leave() {
    let r = rig();
    assert_eq!(r.upsert("h1", true, false)["send"], false);
    assert_eq!(r.upsert("h1", true, true)["send"], false);
    let d = r.act(json!({ "op": "remove", "pot": "p", "ids": ["h1", "open"], "many": true, "origin": "Ich", "hidden": [true, false] }));
    let sends = d["sends"].as_array().unwrap();
    assert_eq!(sends.len(), 1);
    assert_eq!(sends[0]["id"], "open");
    // Kept here all the same: the note and the history have it.
    assert!(r.note("p", "h1") > 0.0);
    r.act(json!({ "op": "historyFlush" }));
    assert!(String::from_utf8(r.store.inner.get(&keys::AREGOLAND_SYNC_HISTORY_V1).unwrap().unwrap()).unwrap().contains("p\\u0000h1"));
}

#[test]
fn a_resend_brings_no_deleted_entry_back() {
    let r = rig();
    r.act(json!({ "op": "remove", "pot": "p", "ids": ["a"], "many": false, "origin": "Ich", "hidden": [false] }));
    let at = r.note("p", "a");
    assert!(at > 0.0);
    r.now.store(NOW + 1000, Ordering::SeqCst);
    let d = r.upsert("a", false, true);
    assert_eq!(d["vol"], true);
    assert_eq!(r.note("p", "a"), at, "the note stays");
    // A real upsert does lift it.
    r.upsert("a", false, false);
    assert_eq!(r.note("p", "a"), 0.0);
}

#[test]
fn a_value_without_its_stamp_does_not_travel() {
    let r = rig();
    r.store.refused.lock().unwrap().insert(STAMP.into());
    for _ in 0..3 {
        let d = r.act(json!({ "op": "valueSend", "pot": "av", "key": STAMP, "ser": "{\"safe\":false}" }));
        assert_eq!(d["send"], false);
    }
    // With room again the same value goes (it never counted as sent).
    r.store.refused.lock().unwrap().clear();
    let d = r.act(json!({ "op": "valueSend", "pot": "av", "key": STAMP, "ser": "{\"safe\":false}" }));
    assert_eq!(d["send"], true);
    assert_eq!(r.stamp().as_deref(), d["updatedAt"].as_str());
}

#[test]
fn an_older_or_unprovable_value_takes_nothing() {
    let r = rig();
    r.act(json!({ "op": "valueSend", "pot": "av", "key": STAMP, "ser": "1" }));
    let take = |r: &Rig, inc_ts: i64, refused: bool| r.act(json!({ "op": "valueTake", "pot": "av", "key": STAMP, "has": true, "oldest": false, "cur": true, "curAt": 0, "incAt": 0, "stampMs": NOW, "incTs": inc_ts, "refused": refused, "ser": "2" }));
    for inc in [NOW - 1, NOW] {
        assert_eq!(take(&r, inc, false)["take"], false, "{inc}");
    }
    // No own stamp, an own value, the stamp key refused: held back, whatever its time.
    let r = rig();
    let d = r.act(json!({ "op": "valueTake", "pot": "av", "key": STAMP, "has": true, "oldest": false, "cur": true, "curAt": 0, "incAt": 0, "stampMs": 0, "incTs": NOW + 3_600_000, "refused": true, "ser": "2" }));
    assert_eq!(d, json!({ "take": false, "deferred": true }));
    // The account key: a younger creation never replaces the older one.
    let d = r.act(json!({ "op": "valueTake", "pot": "ak", "key": STAMP, "has": true, "oldest": true, "cur": true, "curAt": NOW - 10, "incAt": NOW - 5, "stampMs": 0, "incTs": NOW + 1, "refused": false, "ser": "3" }));
    assert_eq!(d["take"], false);
}

#[test]
fn a_refused_apply_leaves_the_last_sent_value() {
    let r = rig();
    r.act(json!({ "op": "valueSend", "pot": "av", "key": STAMP, "ser": "1" }));
    let t = r.act(json!({ "op": "valueTake", "pot": "av", "key": STAMP, "has": true, "oldest": false, "cur": true, "curAt": 0, "incAt": 0, "stampMs": NOW, "incTs": NOW + 1, "refused": false, "ser": "2" }));
    assert_eq!(t["take"], true);
    let d = r.act(json!({ "op": "valueTaken", "pot": "av", "key": STAMP, "ok": false, "stampMs": 0, "updatedAt": "x", "incTs": NOW + 1 }));
    assert_eq!(d["deferred"], true);
    // "2" never counted as sent: once the pot holds it, it goes.
    r.now.store(NOW + 5, Ordering::SeqCst);
    assert_eq!(r.act(json!({ "op": "valueSend", "pot": "av", "key": STAMP, "ser": "1" }))["send"], false);
    assert_eq!(r.act(json!({ "op": "valueSend", "pot": "av", "key": STAMP, "ser": "2" }))["send"], true);
}

#[test]
fn a_removal_beyond_the_calendar_marks_nothing() {
    let r = rig();
    for at in [json!("NaN"), json!("Infinity"), json!(9e15), json!(-9e15)] {
        let d = r.act(json!({ "op": "remove", "pot": "p", "ids": ["z"], "many": false, "origin": "Ich", "at": at, "hidden": [false] }));
        assert_eq!(d["sends"], json!([]), "{at}");
        assert_eq!(r.note("p", "z"), 0.0, "{at}");
    }
}

#[test]
fn a_bulk_change_does_not_announce_a_deleted_entry() {
    let r = rig();
    r.act(json!({ "op": "remove", "pot": "p", "ids": ["gone"], "many": false, "origin": "Ich", "at": NOW, "hidden": [false] }));
    let v = r.ask(json!({ "q": "announcePlan", "pots": [{ "pot": "p", "value": false, "rows": [["gone", 0, NOW - 1], ["gone", 1, NOW - 1], ["new", 0, NOW - 1]] }] }));
    assert_eq!(v, json!([["keep", "send", "send"]]));
}

#[test]
fn an_unregistered_pot_is_said_once() {
    let r = rig();
    let said = (0..500).filter(|_| r.act(json!({ "op": "missing", "call": "syncUpsert", "pot": "x" })).is_string()).count();
    assert_eq!(said, 1);
    assert!(r.act(json!({ "op": "missing", "call": "syncRemove", "pot": "x" })).is_string());
}

#[test]
fn only_a_value_pots_stamp_key_is_written() {
    let r = rig();
    for key in ["aregoland_testrolle", "aregoland_identity", "aregoland_sync_at_", "x"] {
        let wired = r.m.borrow_mut().act(Card::Account, json!({ "sync": { "op": "valueWire", "pot": "av", "key": key, "ser": "null" } }));
        assert!(wired.is_err(), "{key}");
        let sent = r.m.borrow_mut().act(Card::Account, json!({ "sync": { "op": "valueSend", "pot": "av", "key": key, "ser": "1" } }));
        assert!(sent.is_err(), "{key}");
    }
    assert!(r.m.borrow_mut().act(Card::Account, json!({ "sync": { "op": "valueWire", "pot": "av", "key": "aregoland_link_safety_at", "ser": "null" } })).is_ok());
}
