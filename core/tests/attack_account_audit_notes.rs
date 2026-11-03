//! Attacks on the account card's audit notes part (3900al): the rebind
//! hands a child's history to a device under one guardian signature, so it
//! must never widen — a removed device (one that no longer belongs to the
//! child) is never a target even while the cache still lists it, another
//! child's rescued notes never travel to this child, the signed string binds
//! the target device and the guardian so a package cannot be moved, a note
//! never goes to a device of another child, and a cache that reads empty
//! while the server names children never drops what is still owed.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const G: &str = "9a9a9a9a9a9a9a9a9a9a9a9a";
const AT: &str = "2026-11-03T10:00:00.000Z";

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_793_700_000_000) };
    (AppModel::new(cx), store)
}

fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::Account, json!({ "auditNotes": q })).unwrap()
}

fn act(m: &mut AppModel, a: Value) -> Value {
    m.act(Card::Account, json!({ "auditNotes": a })).unwrap()
}

fn children(store: &MemoryStore, rows: Value) {
    store.put(&keys::AREGOLAND_LINKED_CHILDREN, rows.to_string().as_bytes()).unwrap();
}

fn row(id: &str, group: &str, al: &str) -> Value {
    json!({ "childId": id, "groupId": group, "alId": al, "displayName": "Kind" })
}

/// A held note for `child`, as the outbox stores it.
fn held(child: &str, aktion: &str, at: &str) -> Value {
    json!({ "childId": child, "key": format!("audit:{aktion}:{at}"), "createdAt": 1, "message": { "type": "guardian_audit_note", "child_id": child, "guardian_id": G, "kategorie": "konto", "aktion": aktion, "timestamp": at, "signature": "s" } })
}

fn outbox(store: &MemoryStore, items: Vec<Value>) {
    store.put(&keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES, json!(items).to_string().as_bytes()).unwrap();
}

fn orphans(store: &MemoryStore) -> Vec<Value> {
    store.get(&keys::AREGOLAND_AUDIT_REBIND_ORPHANS).unwrap().map_or(Vec::new(), |b| serde_json::from_slice(&b).unwrap())
}

#[test]
fn a_removed_device_is_never_a_target_and_another_childs_notes_never_travel() {
    let (mut m, store) = rig();
    children(&store, json!([row("A1", "A1", "AL-A"), row("A2", "A1", "AL-A"), row("B1", "B1", "AL-B"), row("B2", "B1", "AL-B")]));
    outbox(&store, vec![held("A1", "account_anchor_read", AT), held("B1", "art20_export", AT)]);
    act(&mut m, json!({ "op": "rescue", "device": "A1" }));
    act(&mut m, json!({ "op": "rescue", "device": "B1" }));
    // Its outbox is cleared on removal (as the web does right after the
    // rescue); the cache still lists A1 — it is removed all the same.
    outbox(&store, vec![]);
    let next = ask(&m, json!({ "q": "rebindNext", "child": "A1", "guardian": G }));
    assert_eq!(next["entries"], json!("[]"), "nothing is signed for the removed device");
    assert!(next.get("data").is_none());
    // A2 gets A's notes, never B's.
    let next = ask(&m, json!({ "q": "rebindNext", "child": "A2", "guardian": G }));
    let entries: Vec<Value> = serde_json::from_str(next["entries"].as_str().unwrap()).unwrap();
    assert_eq!(entries, vec![json!({ "kategorie": "konto", "aktion": "account_anchor_read", "timestamp": AT })]);
    // A device that shares no AL-ID, sibling or removed id with an orphan set gets nothing of it.
    children(&store, json!([row("C1", "C1", "AL-C")]));
    assert_eq!(ask(&m, json!({ "q": "rebindNext", "child": "C1", "guardian": G }))["entries"], json!("[]"));
}

#[test]
fn the_signed_string_binds_the_target_and_the_guardian() {
    let (mut m, store) = rig();
    children(&store, json!([row("A1", "A1", "AL-A"), row("A2", "A1", "AL-A"), row("A3", "A1", "AL-A")]));
    outbox(&store, vec![held("A1", "account_anchor_read", AT)]);
    let to2 = ask(&m, json!({ "q": "rebindNext", "child": "A2", "guardian": G }))["data"].clone();
    let to3 = ask(&m, json!({ "q": "rebindNext", "child": "A3", "guardian": G }))["data"].clone();
    let other = ask(&m, json!({ "q": "rebindNext", "child": "A2", "guardian": "OTHER" }))["data"].clone();
    assert!(to2.is_string() && to2 != to3, "a package signed for A2 does not check at A3");
    assert_ne!(to2, other, "nor under another guardian's name");
    assert!(to2.as_str().unwrap().contains("A2") && to2.as_str().unwrap().contains(G));
    // The packages carry the target as their child and the list that was signed.
    let entries = ask(&m, json!({ "q": "rebindNext", "child": "A2", "guardian": G }))["entries"].clone();
    let out = act(&mut m, json!({ "op": "rebindMessages", "targets": ["A2"], "guardian": G, "entries": entries, "signature": "s" }));
    let msg: Value = serde_json::from_str(out[0]["message"].as_str().unwrap()).unwrap();
    assert_eq!((msg["child_id"].clone(), msg["guardian_id"].clone(), out[0]["key"].clone()), (json!("A2"), json!(G), json!("audit-rebind:A2")));
}

#[test]
fn a_note_goes_only_to_the_devices_of_its_child() {
    let (mut m, store) = rig();
    children(&store, json!([row("A1", "A1", "AL-A"), row("A2", "A1", "AL-A"), row("B1", "B1", "AL-B")]));
    let plan = act(&mut m, json!({ "op": "notePlan", "guardian": G, "child": "A2", "kategorie": "konto", "aktion": "account_anchor_read", "signature": "s", "signedTimestamp": AT }));
    let to: Vec<Value> = plan["deliveries"].as_array().unwrap().iter().map(|d| d["child"].clone()).collect();
    assert_eq!(to, vec![json!("A1"), json!("A2")]);
    // Without the action's own signature nothing travels — only the own log entry.
    let plan = act(&mut m, json!({ "op": "notePlan", "guardian": G, "child": "A2", "kategorie": "konto", "aktion": "account_anchor_read", "signedTimestamp": AT }));
    assert_eq!(plan["deliveries"], json!([]));
    let plan = act(&mut m, json!({ "op": "notePlan", "guardian": G, "child": "A2", "kategorie": "konto", "aktion": "account_anchor_read", "signature": "", "signedTimestamp": AT }));
    assert_eq!(plan["deliveries"], json!([]));
}

#[test]
fn a_cache_that_reads_empty_never_drops_what_is_owed() {
    let (mut m, store) = rig();
    children(&store, json!([row("A1", "A1", "AL-A"), row("A2", "A1", "AL-A")]));
    outbox(&store, vec![held("A1", "account_anchor_read", AT)]);
    act(&mut m, json!({ "op": "rescue", "device": "A1" }));
    assert_eq!(orphans(&store).len(), 1);
    store.remove(&keys::AREGOLAND_LINKED_CHILDREN).unwrap();
    act(&mut m, json!({ "op": "dropOrphans", "serverChildren": 1 }));
    assert_eq!(orphans(&store).len(), 1, "the server names a child: an empty cache is a read failure");
    // The child still linked keeps them after a device change (by its AL-ID).
    children(&store, json!([row("A9", "A9", "AL-A")]));
    act(&mut m, json!({ "op": "dropOrphans", "serverChildren": 1 }));
    assert_eq!(orphans(&store).len(), 1);
    // Only when the server itself names no child are they dropped.
    store.remove(&keys::AREGOLAND_LINKED_CHILDREN).unwrap();
    act(&mut m, json!({ "op": "dropOrphans", "serverChildren": 0 }));
    assert!(orphans(&store).is_empty());
}
