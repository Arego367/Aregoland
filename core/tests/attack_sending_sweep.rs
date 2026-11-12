//! Attacks on the sweep at start (4454ac, card 0's part `delivery`): a
//! withdrawal kept alive by an order of another queue or another kind, a
//! list's start that keeps a task's records, a gone object kept by a
//! look-alike id, shapes the face does not know.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn empty() -> Value {
    json!({ "mine": [], "events": [], "echoes": [], "orders": [], "tasks": [], "lists": [], "answers": [], "moments": [], "areas": [], "budget": [], "pending": [] })
}

fn shown(m: &AppModel, stands: Value) -> Result<(Vec<String>, Vec<String>), ()> {
    match m.query(Card::App, json!({ "delivery": { "q": "shownSendings", "stands": stands } })) {
        Ok(Value::String(s)) => {
            let v: Value = serde_json::from_str(&s).unwrap();
            let list = |k: &str| v[k].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
            Ok((list("ids"), list("prefixes")))
        }
        _ => Err(()),
    }
}

/// Only the withdrawal order of its own queue and kind keeps a withdrawal,
/// and only with a text id.
#[test]
fn a_withdrawal_is_kept_only_by_its_own_order() {
    let m = model();
    let mut st = empty();
    st["orders"] = json!([
        { "family": "task", "order": r#"{"kind":"invite_cancel","eventId":"e1"}"# },
        { "family": "calendar", "order": r#"{"kind":"invite","eventId":"e2"}"# },
        { "family": "calendar", "order": r#"{"kind":"invite_cancel","eventId":3}"# },
        { "family": "calendar", "order": r#"{"kind":"invite_cancel","taskId":"e4"}"# },
        { "family": "calendar", "order": r#"{"kind":"invite_cancel","eventId":"e5"}"# },
        { "family": "task", "order": "null" },
        { "family": "calendar", "order": "[1]" },
    ]);
    assert_eq!(shown(&m, st).unwrap().0, vec!["withdraw:event:e5"]);
}

/// A list keeps its entries' states by their start — never a task's, never
/// another list whose id merely begins the same.
#[test]
fn a_list_start_keeps_only_its_own_entries() {
    let m = model();
    let mut st = empty();
    st["lists"] = json!(["l1"]);
    let (ids, prefixes) = shown(&m, st).unwrap();
    assert_eq!(prefixes, vec!["list-item-status:l1:"]);
    let kept = |id: &str| ids.iter().any(|x| x == id) || prefixes.iter().any(|p| id.starts_with(p.as_str()));
    assert!(kept("list-item-status:l1:i9"));
    assert!(!kept("list-item-status:l10:i9"));
    assert!(!kept("task-status:l1"), "a list keeps no task state");
    assert!(!kept("chat:l1"));
}

/// What does not stand is not shown: nothing from nothing, and an object of
/// one area keeps no record of another.
#[test]
fn nothing_stands_for_what_is_gone() {
    let m = model();
    assert_eq!(shown(&m, empty()).unwrap(), (vec![], vec![]));
    let mut st = empty();
    st["areas"] = json!([["poll", "x1"]]);
    let ids = shown(&m, st).unwrap().0;
    assert_eq!(ids, vec!["circle:poll:x1"]);
}

/// Shapes the face does not know are refused, not guessed.
#[test]
fn the_face_refuses_what_it_does_not_know() {
    let m = model();
    let mut extra = empty();
    extra["chats"] = json!([]);
    let mut bad_order = empty();
    bad_order["orders"] = json!([{ "family": "task", "order": "not json" }]);
    let mut bad_pair = empty();
    bad_pair["echoes"] = json!([["event"]]);
    let mut missing = empty();
    missing.as_object_mut().unwrap().remove("tasks");
    for st in [extra, bad_order, bad_pair, missing, json!([])] {
        assert!(shown(&m, st.clone()).is_err(), "{st}");
    }
}
