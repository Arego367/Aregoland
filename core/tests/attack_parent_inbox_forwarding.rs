//! Attacks on card 2's forwarding to the guardians (cover 4456, piece
//! 4456aa): from FSK 12 no report may go (but the stranger's request and the
//! child's own ask for a house above its level), no field may grow past its
//! bound into the envelope, a stranger may not reach the guardians more than
//! once a day with resends, a late failure may not lift a newer mark, a
//! cloud service is reported only by a child under 12, and the JSON face
//! refuses bent questions.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_794_560_400_000) };
    AppModel::new(cx)
}

fn q(m: &mut AppModel, b: Value) -> Value {
    m.query(Card::Account, json!({ "parentInbox": b })).unwrap()
}

fn go(m: &mut AppModel, from: &str, kind: &str, now: f64) -> bool {
    m.act(Card::Account, json!({ "parentInbox": { "op": "mark", "from": from, "kind": kind, "now": now } })).unwrap()["go"] == json!(true)
}

#[test]
fn from_twelve_nothing_goes_but_the_two_exceptions() {
    let mut m = rig();
    let gate = |m: &mut AppModel, p: Value, tier: &str| q(m, json!({ "q": "gate", "payload": p.to_string(), "tier": tier })) == json!(true);
    for t in ["contact_scan_request", "child_cloud_service_added", "space_join_request", "group_join_request"] {
        assert!(!gate(&mut m, json!({ "t": t }), "none"), "{t} goes at tier none");
        assert!(gate(&mut m, json!({ "t": t }), "wake"));
    }
    assert!(gate(&mut m, json!({ "t": "stranger_request" }), "none"));
    assert!(gate(&mut m, json!({ "t": "space_join_request", "above_level": true }), "none"));
    assert!(!gate(&mut m, json!({ "t": "space_join_request", "above_level": "true" }), "none"), "only a real true");
}

#[test]
fn no_field_grows_past_its_bound() {
    let mut m = rig();
    let req = json!({ "fromDeviceId": "i".repeat(500), "fromDisplayName": "n".repeat(500), "kind": "message", "preview": "p".repeat(500) });
    let forms = q(&mut m, json!({ "q": "stranger", "req": req.to_string() }));
    let full: Value = serde_json::from_str(forms["full"].as_str().unwrap()).unwrap();
    let stub: Value = serde_json::from_str(forms["stub"].as_str().unwrap()).unwrap();
    assert_eq!(full["from_device_id"].as_str().unwrap().len(), 64);
    assert_eq!(full["from_display_name"].as_str().unwrap().len(), 80);
    assert_eq!(full["preview"].as_str().unwrap().len(), 80);
    assert!(stub.get("from_display_name").is_none() && stub.get("preview").is_none(), "no stranger plaintext rests in the stub");
    let call = q(&mut m, json!({ "q": "stranger", "req": json!({ "fromDeviceId": "x", "kind": "call", "preview": "secret" }).to_string() }));
    assert!(!call["full"].as_str().unwrap().contains("secret"), "a preview only for a message");
    let cloud: Value = serde_json::from_str(q(&mut m, json!({ "q": "cloud", "provider": "p".repeat(99), "label": "l".repeat(99), "child": true, "fsk": 6 })).as_str().unwrap()).unwrap();
    assert_eq!((cloud["provider"].as_str().unwrap().len(), cloud["label"].as_str().unwrap().len()), (32, 80));
}

#[test]
fn a_stranger_reaches_the_guardians_once_a_day() {
    let mut m = rig();
    let t0 = 1_794_560_400_000.0;
    assert!(go(&mut m, "S", "connect", t0));
    for k in 1..50 {
        assert!(!go(&mut m, "S", "connect", t0 + f64::from(k) * 1_000_000.0), "a resend within the day");
    }
    assert!(go(&mut m, "S", "connect", t0 + 86_400_000.0));
    assert!(go(&mut m, "S", "message", t0 + 86_400_001.0), "a message is not held back");
    // A late failure of the first request does not lift the newer mark.
    m.act(Card::Account, json!({ "parentInbox": { "op": "forget", "from": "S", "kind": "connect", "at": t0 } })).unwrap();
    assert!(!go(&mut m, "S", "connect", t0 + 86_400_002.0));
}

#[test]
fn only_a_child_under_twelve_reports_a_cloud_service() {
    let mut m = rig();
    for (child, fsk) in [(true, 12.0), (true, 16.0), (false, 0.0), (false, 18.0)] {
        assert_eq!(q(&mut m, json!({ "q": "cloud", "provider": "g", "label": "x", "child": child, "fsk": fsk })), Value::Null, "{child} {fsk}");
    }
    assert!(q(&mut m, json!({ "q": "cloud", "provider": "g", "label": "x", "child": true, "fsk": 6 })).is_string());
}

#[test]
fn bent_questions_are_refused() {
    let mut m = rig();
    for b in [json!({ "q": "gate", "payload": "{}" }), json!({ "q": "cloud", "child": true }), json!({ "q": "stranger", "req": "not json" })] {
        assert!(m.query(Card::Account, json!({ "parentInbox": b.clone() })).is_err(), "{b}");
    }
    assert!(m.act(Card::Account, json!({ "parentInbox": { "op": "mark", "from": "S" } })).is_err());
}
