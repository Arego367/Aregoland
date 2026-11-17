//! Attacks on the guardian relay queue's rules the web kept (cover 4456,
//! piece 4456ao): whom an entry could not be sealed for never travels to the
//! own devices; an entry is dropped only on a fact read on this device and
//! never on a missing one, and a stranger's request or a withdrawal never
//! ends by its object; half a set of envelopes never goes out, nor a set with
//! a device it failed for; only the wake tier wakes and only a real answer
//! counts as woken; the receipt's account size never travels unsigned, never
//! for no number; nothing of the profile goes from FSK 12; the JSON face
//! refuses bent questions.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::new());
    (AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) }), store)
}

fn q(m: &AppModel, b: Value) -> Value {
    m.query(Card::Account, json!({ "guardianRelay": b })).unwrap()
}

fn gone(m: &AppModel, payload: Value, facts: Value) -> Value {
    q(m, json!({ "q": "gone", "payload": payload, "facts": facts }))
}

#[test]
fn whom_it_could_not_seal_for_never_travels() {
    let (m, store) = rig();
    let list = json!([{ "relayId": "r1", "key": "k", "payload": { "t": "x" }, "createdAt": 1, "unsealedFor": ["G2"], "sealed": ["E"], "sealedFor": ["G1"] }]);
    store.put(&keys::AREGOLAND_PENDING_GUARDIAN_RELAYS, list.to_string().as_bytes()).unwrap();
    let out: Value = serde_json::from_str(q(&m, json!({ "q": "travelling" })).as_str().unwrap()).unwrap();
    assert!(out[0].get("unsealedFor").is_none(), "the gap stays on this device");
    assert_eq!(out[0]["sealed"], json!(["E"]), "the envelopes travel");
    // An entry without its id: nothing travels until it has one.
    store.put(&keys::AREGOLAND_PENDING_GUARDIAN_RELAYS, json!([{ "key": "k" }]).to_string().as_bytes()).unwrap();
    assert_eq!(q(&m, json!({ "q": "travelling" })), json!("[]"));
}

#[test]
fn an_entry_goes_only_on_a_fact_read_here_never_on_a_missing_one() {
    let (m, _) = rig();
    // Asked first, never guessed.
    let first = gone(&m, json!({ "t": "space_join_request", "space_id": "S" }), json!({}));
    assert_eq!(first, json!({ "ask": ["wish"], "id": "S" }));
    assert_eq!(gone(&m, json!({ "t": "space_join_request", "space_id": "S" }), json!({ "wish": null }))["gone"], false, "no wish: kept (the store may not have taken it)");
    assert_eq!(gone(&m, json!({ "t": "space_join_request", "space_id": "S" }), json!({ "wish": { "withdrawn": "yes" } }))["gone"], false, "only `true` withdraws");
    assert_eq!(gone(&m, json!({ "t": "contact_scan_request", "from_device_id": "D" }), json!({}))["id"], "contact:D", "the record's id");
    assert_eq!(gone(&m, json!({ "t": "contact_scan_request", "from_device_id": "D" }), json!({ "withdrawn": 1 }))["gone"], false);
    assert_eq!(gone(&m, json!({ "t": "group_join_request", "group_id": "G" }), json!({ "admitted": false, "admission": "guardian" }))["gone"], false);
    assert_eq!(gone(&m, json!({ "t": "group_join_request", "group_id": "G" }), json!({ "admitted": "true", "admission": "none" }))["gone"], false, "only `true` admits");
    assert_eq!(gone(&m, json!({ "t": "group_create_request", "request_id": "W" }), json!({ "creation": {} }))["gone"], false, "a held wish asks still");
    assert_eq!(gone(&m, json!({ "t": "calendar_invite_request", "event_id": "E" }), json!({ "invite": false }))["gone"], false, "only `null` is not held");
    // No id: kept, nothing asked.
    for t in ["space_join_request", "group_join_request", "group_create_request", "contact_scan_request", "calendar_invite_request"] {
        assert_eq!(gone(&m, json!({ "t": t }), json!({})), json!({ "gone": false }), "{t}");
    }
    // A stranger's request, a withdrawal, a report: never by their object, whatever facts are claimed.
    for t in ["stranger_request", "group_create_withdrawn", "calendar_invite_withdrawn", "child_cloud_service_added", "unknown"] {
        assert_eq!(gone(&m, json!({ "t": t, "request_id": "W", "event_id": "E" }), json!({ "creation": null, "invite": null, "withdrawn": true })), json!({ "gone": false }), "{t}");
    }
}

#[test]
fn half_a_set_never_goes_out() {
    let (m, _) = rig();
    let set = |sealed: Value, live: u32, entry: bool, failed: u32| q(&m, json!({ "q": "set", "sealed": sealed, "live": live, "entrySealed": entry, "failed": failed }));
    assert_eq!(set(json!(["A"]), 2, false, 0), json!({ "frame": null, "failed": "1/2" }));
    assert_eq!(set(json!(["A", "B"]), 2, false, 1)["frame"], Value::Null, "a device it failed for: nothing");
    assert_eq!(set(json!(["A", "B", "C"]), 2, false, 0)["frame"], Value::Null, "more envelopes than devices is no full set either");
    assert_eq!(set(json!([]), 0, false, 0), json!({ "frame": null, "failed": null }), "nobody: nothing, and no gap");
    assert_eq!(set(json!([]), 3, true, 0)["frame"], Value::Null, "a sealed entry without envelopes sends nothing");
    let frame: Value = serde_json::from_str(set(json!(["A\"x", "B"]), 2, false, 0)["frame"].as_str().unwrap()).unwrap();
    assert_eq!(frame, json!({ "type": "guardian_relay", "sealed": ["A\"x", "B"] }), "only the envelopes");
    assert_eq!(q(&m, json!({ "q": "flushes", "live": 0 })), json!(false), "no device, nothing sealed: no flush");
}

#[test]
fn only_the_wake_tier_wakes_and_only_a_real_answer_counts() {
    let (m, _) = rig();
    for tier in ["silent", "Wake", " wake", ""] {
        assert_eq!(q(&m, json!({ "q": "wakes", "tier": tier })), json!(false), "{tier}");
    }
    for r in ["2000", "20", "２00", "x200", "200 ", "gedrosselt!", "Pausiert"] {
        assert_eq!(q(&m, json!({ "q": "wakeOutcome", "result": r, "catchUp": true })), json!("none"), "{r}");
    }
    assert_eq!(q(&m, json!({ "q": "wakeOutcome", "result": "gedrosselt", "catchUp": false })), json!("none"), "one catch-up, never a second");
}

#[test]
fn the_account_size_never_travels_unsigned_or_for_no_number() {
    let (m, _) = rig();
    let plan = |size: f64| q(&m, json!({ "q": "ackPlan", "device": "G", "child": "K", "relayId": "r", "size": size }));
    for size in [0.0, -1.0] {
        assert_eq!(plan(size)["sizeData"], Value::Null, "{size}: no section");
    }
    let frame = |sig: Option<&str>| -> Value {
        let mut b = json!({ "q": "ackFrame", "device": "G", "child": "K", "relayId": "r", "size": 3, "signature": "S" });
        if let Some(s) = sig {
            b["sizeSignature"] = json!(s);
        }
        serde_json::from_str(q(&m, b).as_str().unwrap()).unwrap()
    };
    assert!(frame(None).get("devices").is_none(), "no section without its signature");
    assert!(frame(Some("")).get("devices").is_none(), "an empty signature is none");
    assert_eq!(frame(Some("Z"))["devices"], 3);
    for (d, c, r) in [("", "K", "r"), ("G", "", "r"), ("G", "K", "")] {
        assert_eq!(q(&m, json!({ "q": "ackPlan", "device": d, "child": c, "relayId": r, "size": 3 })), Value::Null);
    }
    assert_ne!(plan(3.0)["data"], plan(3.0)["sizeData"], "the section's string is its own");
}

#[test]
fn nothing_of_the_profile_goes_from_fsk_12() {
    let (m, _) = rig();
    for fsk in [12.0, 16.0, 18.0] {
        assert_eq!(q(&m, json!({ "q": "profileEdit", "child": "K", "nickname": "Mia", "fsk": fsk })), Value::Null, "{fsk}");
    }
    assert!(q(&m, json!({ "q": "profileEdit", "child": "K", "nickname": "Mia", "fsk": 6 }))["fits"].as_bool().unwrap());
}

#[test]
fn the_json_face_refuses_bent_questions() {
    let (m, _) = rig();
    for bent in [
        json!({ "q": "gone" }),
        json!({ "q": "set", "sealed": "A", "live": 1, "entrySealed": false }),
        json!({ "q": "set", "sealed": [], "live": "1", "entrySealed": false }),
        json!({ "q": "wakes" }),
        json!({ "q": "wakeOutcome", "result": "200" }),
        json!({ "q": "ackPlan", "device": "G", "child": "K", "relayId": "r" }),
        json!({ "q": "ackFrame", "device": "G", "child": "K", "relayId": "r", "size": 1 }),
        json!({ "q": "flushes" }),
        json!({ "q": "profileEdit", "child": "K", "nickname": "M", "fsk": "12" }),
    ] {
        assert!(m.query(Card::Account, json!({ "guardianRelay": bent.clone() })).is_err(), "{bent}");
    }
}
