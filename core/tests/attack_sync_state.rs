//! Attacks on the state this device hands its siblings (4928e, card 4 part
//! `sync`). An entry that is merely missing here (a refused write, a capped
//! read) tries to go out as a removal and take it from every other device
//! (1445); a hidden identity's entry tries to travel by id or by content
//! (3301 H5b); a malformed question from a broken platform tries to crash the
//! answer; the reconnect offer tries to carry ids or content (869: only
//! amounts). None of that may count.

use std::cell::RefCell;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_793_275_200_000;

fn rig() -> RefCell<AppModel> {
    let now = Arc::new(AtomicI64::new(NOW));
    let n = now.clone();
    RefCell::new(AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) }))
}

fn ask(m: &RefCell<AppModel>, q: Value) -> Result<Value, String> {
    m.borrow().query(Card::Account, json!({ "sync": q })).map_err(|e| e.to_string())
}

fn act(m: &RefCell<AppModel>, a: Value) {
    m.borrow_mut().act(Card::Account, json!({ "sync": a })).unwrap();
}

#[test]
fn a_missing_entry_without_evidence_is_no_removal() {
    let m = rig();
    act(&m, json!({ "op": "historyRecord", "pot": "p", "id": "kept-elsewhere", "origin": "Ich" }));
    act(&m, json!({ "op": "historyRecord", "pot": "p", "id": "really-gone", "origin": "Ich", "deleted": (NOW - 5) as f64 }));
    let d = ask(&m, json!({ "q": "deltaPlan", "since": NOW, "pots": { "p": { "ids": [], "home": [] } }, "rowHome": [false, false] })).unwrap();
    let picks = d["picks"].as_array().unwrap();
    assert_eq!(picks.len(), 1, "{d}");
    assert_eq!(picks[0]["id"], "really-gone");
    assert_eq!(picks[0]["at"], json!(NOW - 5));
}

#[test]
fn a_hidden_identitys_entry_never_leaves() {
    let m = rig();
    act(&m, json!({ "op": "historyRecord", "pot": "p", "id": "a", "origin": "Ich" }));
    act(&m, json!({ "op": "historyRecord", "pot": "p", "id": "b", "origin": "Ich" }));
    // By content (home of the item) and by id (rowHome).
    let d = ask(&m, json!({ "q": "deltaPlan", "since": NOW, "pots": { "p": { "ids": ["a", "b"], "home": [true, false] } }, "rowHome": [false, true] })).unwrap();
    assert_eq!(d["picks"], json!([]), "{d}");
    let f = ask(&m, json!({ "q": "fullPlan", "needId": false, "origins": true, "pots": [{ "pot": "p", "ids": ["a", "b"], "home": [true, true] }] })).unwrap();
    assert_eq!(f["pots"][0]["keep"], json!([]));
    assert_eq!(f["pots"][0]["changedAt"], json!([]));
}

#[test]
fn malformed_questions_are_refused_not_crashed() {
    let m = rig();
    for q in [
        json!({ "q": "fullPlan", "needId": false, "origins": false, "pots": [{ "pot": "p", "ids": ["a"], "home": [] }] }),
        json!({ "q": "fullPlan", "needId": false, "origins": false, "pots": [{ "ids": ["a"], "home": [false] }] }),
        json!({ "q": "fullPlan", "needId": false, "origins": false, "restore": "not json", "pots": [] }),
        json!({ "q": "deltaPlan", "since": NOW, "pots": [1], "rowHome": [] }),
        json!({ "q": "restoreOffer", "pots": [{ "pot": "p" }] }),
    ] {
        assert!(ask(&m, q.clone()).is_err(), "{q}");
    }
    // An out-of-range row flag list is read as „not home", never out of bounds.
    act(&m, json!({ "op": "historyRecord", "pot": "p", "id": "a", "origin": "Ich" }));
    assert!(ask(&m, json!({ "q": "deltaPlan", "since": NOW, "pots": { "p": { "ids": ["a"], "home": [false] } }, "rowHome": [] })).is_ok());
}

#[test]
fn the_offer_carries_amounts_only() {
    let m = rig();
    let o = ask(&m, json!({ "q": "restoreOffer", "pots": [{ "pot": "diary_entry", "sizes": [10, 20], "ats": ["2026-01-01T00:00:00.000Z", ""] }, { "pot": "empty", "sizes": [], "ats": [] }] })).unwrap();
    assert_eq!(o, json!([["diary_entry", { "n": 2, "bytes": 30, "oldest": "2026-01-01T00:00:00.000Z", "newest": "2026-01-01T00:00:00.000Z" }]]));
}
