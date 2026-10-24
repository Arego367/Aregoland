//! A broken stored page report under attack (CEO 3642bt item 1, card
//! 0.134.4): an entry of a house's page-report list that is not a kept
//! report — `null`, a number, a `receivedAt` that is no string — is skipped
//! when the list is read and falls out at the next store. It never makes a
//! later report of that house throw, and the reports beside it stay.

use std::sync::Arc;

use aregoland_core::doors::families;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const T0: i64 = 1_792_584_000_000;

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::default());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| T0) };
    (AppModel::new(cx), store)
}

fn page(id: &str, at: &str) -> Value {
    json!({
        "id": id, "received_at": at, "target": { "kind": "block", "id": "termine", "title": "Termine" },
        "quote": "q", "reasons": ["spam"], "note": "n", "contact": null, "name": null, "good_faith": false,
    })
}

fn founder_report(m: &AppModel, id: &str, at: &str) -> Value {
    m.query(Card::App, json!({ "reports": { "q": "founderReport", "space": "s1", "node": "n1", "raw": page(id, at).to_string() } })).unwrap()
}

fn list(m: &AppModel) -> Value {
    serde_json::from_str(m.query(Card::App, json!({ "reports": { "q": "pageReports", "space": "s1" } })).unwrap().as_str().unwrap()).unwrap()
}

#[test]
fn a_broken_entry_never_makes_a_later_report_throw() {
    let (mut m, store) = rig();
    let key = families::AREGOLAND_PAGE_REPORTS_.key("s1");
    let kept = founder_report(&m, "00000001-0000-0000-0000-000000000000", "2026-10-21T10:00:00.000Z");
    let kept: Value = serde_json::from_str(kept.as_str().unwrap()).unwrap();
    // What a broken or foreign write left: null, a number, a time as a number,
    // an object without a time — beside one good report.
    let broken = json!([null, 7, { "id": "x", "receivedAt": 5 }, { "id": "y" }, kept]);
    store.put(&key, broken.to_string().as_bytes()).unwrap();

    assert_eq!(list(&m), json!([kept]), "reading skips what is not a kept report");

    let next = founder_report(&m, "00000002-0000-0000-0000-000000000000", "2026-10-22T10:00:00.000Z");
    let done = m.act(Card::App, json!({ "reports": { "op": "pageStore", "report": next } })).expect("a broken entry must not make the store throw");
    assert_eq!(done, json!({ "ret": true, "event": true }));
    let after = list(&m);
    assert_eq!(after.as_array().unwrap().len(), 2, "the new one and the good old one");
    assert_eq!(after[0]["id"], json!("00000002-0000-0000-0000-000000000000"), "newest first");
    let stored: Value = serde_json::from_slice(&store.get(&key).unwrap().unwrap()).unwrap();
    assert_eq!(stored, after, "the broken entries fell out at the store");
}

#[test]
fn a_report_without_its_time_is_not_stored() {
    let (mut m, store) = rig();
    let bad = json!({ "id": "00000003-0000-0000-0000-000000000000", "spaceId": "s1", "receivedAt": 1 }).to_string();
    let done = m.act(Card::App, json!({ "reports": { "op": "pageStore", "report": bad } })).unwrap();
    assert_eq!(done, json!({ "ret": false, "event": false }));
    assert!(store.get(&families::AREGOLAND_PAGE_REPORTS_.key("s1")).unwrap().is_none());
}
