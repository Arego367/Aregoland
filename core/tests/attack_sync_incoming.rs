//! Attacks on what becomes of a sibling's change (4928s, card 4 part
//! `sync`). A late or replayed removal tries to delete an edit made on this
//! device after it; a replayed old entry tries to bring back what was deleted
//! here; a store that refused the write tries to get the entry booked as
//! present (so this device would hand it on as if it lay here); an empty id
//! or an unknown pot tries to plant a deletion note; a full state tries to
//! prune entries edited after its note. None of that may count.

use std::cell::RefCell;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_793_275_200_000; // 2026-10-29T12:00:00Z

struct Rig {
    m: RefCell<AppModel>,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(NOW));
    let n = now.clone();
    let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) });
    Rig { m: RefCell::new(m), store }
}

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.borrow().query(Card::Account, json!({ "sync": q })).unwrap()
    }
    fn act(&self, a: Value) -> Value {
        self.m.borrow_mut().act(Card::Account, json!({ "sync": a })).unwrap()
    }
    fn notes(&self) -> String {
        self.store.get(&keys::AREGOLAND_SYNC_TOMBSTONES).unwrap().map(|b| String::from_utf8(b).unwrap()).unwrap_or_default()
    }
    fn rows(&self) -> usize {
        self.ask(json!({ "q": "historySince", "since": 0 }))["rows"].as_array().map_or(0, Vec::len)
    }
}

#[test]
fn a_late_removal_does_not_delete_a_newer_local_edit() {
    let r = rig();
    let s = r.act(json!({ "op": "removalStart", "pot": "p", "known": true, "id": "a", "at": (NOW - 60_000) as f64, "localTs": NOW as f64 }));
    assert_eq!(s["outcome"], "declined");
    assert!(!r.notes().contains("\"a\""), "a note was planted: {}", r.notes());
    // Equal stamps: the removal goes on (2912x: only a NEWER edit wins).
    assert_eq!(r.act(json!({ "op": "removalStart", "pot": "p", "known": true, "id": "a", "at": NOW as f64, "localTs": NOW as f64 }))["go"], true);
}

#[test]
fn a_replayed_old_entry_stays_deleted() {
    let r = rig();
    assert_eq!(r.act(json!({ "op": "removalStart", "pot": "p", "known": true, "id": "a", "at": NOW as f64 }))["go"], true);
    assert_eq!(r.ask(json!({ "q": "entryPlan", "pot": "p", "known": true, "id": "a", "ts": (NOW - 1) as f64 }))["outcome"], "declined");
    // A real later edit comes in again.
    assert_eq!(r.ask(json!({ "q": "entryPlan", "pot": "p", "known": true, "id": "a", "ts": (NOW + 1) as f64 }))["go"], true);
}

#[test]
fn a_refused_write_is_never_booked_as_present() {
    let r = rig();
    let d = r.act(json!({ "op": "entryDone", "pot": "p", "id": "a", "origin": "Tablet", "accepted": true, "rejected": true, "applied": true, "deferred": false }));
    assert_eq!(d["outcome"], "missed");
    assert_eq!(d["why"], "Speicher abgelehnt");
    assert_eq!(r.rows(), 0, "a refused entry got a history row");
    let d = r.act(json!({ "op": "removalDone", "pot": "p", "id": "b", "origin": "Tablet", "at": NOW as f64, "rejected": true, "removed": true }));
    assert_eq!(d["why"], "Speicher abgelehnt");
    assert_eq!(r.rows(), 0, "a refused removal got a history row");
    // A refused pot check is no entry either, whatever the pot reported.
    assert_eq!(r.act(json!({ "op": "entryDone", "pot": "p", "id": "c", "origin": "Tablet", "accepted": false, "rejected": false, "applied": true, "deferred": false }))["outcome"], "declined");
    assert_eq!(r.rows(), 0);
}

#[test]
fn no_note_without_an_id_or_a_known_pot() {
    let r = rig();
    for (known, id) in [(true, json!(null)), (true, json!("")), (false, json!("a"))] {
        let s = r.act(json!({ "op": "removalStart", "pot": "p", "known": known, "id": id, "at": NOW as f64 }));
        assert_ne!(s["go"], true, "{s}");
    }
    assert_eq!(r.notes(), "", "a note was planted");
}

#[test]
fn a_full_state_prunes_only_what_its_note_covers() {
    let r = rig();
    r.act(json!({ "op": "merge", "incoming": json!({ "p": { "a": NOW, "b": NOW } }).to_string(), "allowed": null }));
    let at = r.ask(json!({ "q": "pruneIds", "pot": "p", "items": [["a", (NOW - 1) as f64], ["b", (NOW + 1) as f64], ["", 0.0], ["c", 0.0]] }));
    assert_eq!(at, json!([0]));
}
