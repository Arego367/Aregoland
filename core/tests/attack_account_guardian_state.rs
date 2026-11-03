//! Attacks on the account card's guardian state part (3900am): a child's
//! report tells a guardian what the other guardian set at the child, and it
//! arrives over the open relay — so it must be signed by exactly this child
//! device (its known key wins over any carried one, a carried one counts only
//! when it certifies the child), must not be bent after signing nor replayed
//! under another child's frame; a stamp in the far future must not freeze a
//! value at the child; adopting a report must take no more than the eight
//! profile fields and never a grant about the child itself; a self-determined
//! child moves nothing; and the legacy report carries only set fields.

use std::sync::Arc;

use aregoland_core::crypto::P256Secret;
use aregoland_core::doors::keys;
use aregoland_core::formats::account::{device_id, public_jwk, sign_data};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_793_703_600_000;
const DOMAIN: &str = "aregoland-child-guardian-state:v1:";

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) };
    (AppModel::new(cx), store)
}

fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::Account, json!({ "guardianState": q })).unwrap()
}

fn act(m: &mut AppModel, a: Value) -> Value {
    m.act(Card::Account, json!({ "guardianState": a })).unwrap()
}

/// An opened report: the body signed by `signer`, its key carried or not.
fn outer(signer: &P256Secret, body: &Value, carry: bool) -> String {
    let b = body.to_string();
    let sig = sign_data(signer, &format!("{DOMAIN}{b}"));
    let mut o = json!({ "body": b, "sig": sig });
    if carry {
        o["jwk"] = public_jwk(&signer.public());
    }
    o.to_string()
}

fn admit(m: &AppModel, child: &str, outer: &str, known: Option<&P256Secret>) -> Value {
    let mut q = json!({ "q": "admit", "child": child, "outer": outer });
    if let Some(k) = known {
        q["known"] = json!(public_jwk(&k.public()).to_string());
    }
    ask(m, q)
}

fn body(child: &str) -> Value {
    json!({ "child_id": child, "sent_at": "2026-11-03T11:00:00.000Z", "state": { "settings": { "fsk": { "payload": "{\"level\":6}", "at": "2026-11-03T10:00:00.000Z" } }, "contacts": {} } })
}

#[test]
fn only_this_child_device_signs_a_report() {
    let (m, _) = rig();
    let (kid, evil) = (P256Secret::generate().unwrap(), P256Secret::generate().unwrap());
    let id = device_id(&kid.public());
    assert!(admit(&m, &id, &outer(&kid, &body(&id), false), Some(&kid)).get("state").is_some());
    // Another device signs and carries its own key: it does not certify the child.
    assert_eq!(admit(&m, &id, &outer(&evil, &body(&id), true), None), json!({ "reason": "no-key" }));
    // The known key wins: even a carried key that certifies the child does not
    // replace it (a key the device has moved on from).
    assert_eq!(admit(&m, &id, &outer(&kid, &body(&id), true), Some(&evil)), json!({ "reason": "bad-signature" }));
    assert_eq!(admit(&m, &id, &outer(&evil, &body(&id), true), Some(&kid)), json!({ "reason": "bad-signature" }));
    // Without a known key, the carried key that certifies the child counts.
    assert!(admit(&m, &id, &outer(&kid, &body(&id), true), None).get("state").is_some());
}

#[test]
fn a_report_bent_or_moved_to_another_child_is_refused() {
    let (m, _) = rig();
    let (kid, other) = (P256Secret::generate().unwrap(), P256Secret::generate().unwrap());
    let (id, other_id) = (device_id(&kid.public()), device_id(&other.public()));
    let good: Value = serde_json::from_str(&outer(&kid, &body(&id), false)).unwrap();
    // Bent after signing.
    let mut bent = good.clone();
    bent["body"] = json!(good["body"].as_str().unwrap().replace("level\\\":6", "level\\\":0"));
    assert_eq!(admit(&m, &id, &bent.to_string(), Some(&kid)), json!({ "reason": "bad-signature" }));
    // A signature moved from another body.
    let mut moved = serde_json::from_str::<Value>(&outer(&kid, &body("ELSE"), false)).unwrap();
    moved["sig"] = good["sig"].clone();
    assert_eq!(admit(&m, &id, &moved.to_string(), Some(&kid)), json!({ "reason": "bad-signature" }));
    // The other child's genuine report, sent in this child's frame — and this
    // child's report naming the other child.
    assert_eq!(admit(&m, &id, &outer(&other, &body(&other_id), false), Some(&kid)), json!({ "reason": "bad-signature" }));
    assert_eq!(admit(&m, &id, &outer(&kid, &body(&other_id), false), Some(&kid)), json!({ "reason": "unreadable" }));
    // Not even readable outer forms get through.
    for o in ["", "5", "{\"body\":5,\"sig\":\"s\"}", "{\"body\":\"{}\"}"] {
        assert_eq!(admit(&m, &id, o, Some(&kid)), json!({ "reason": "unreadable" }), "{o}");
    }
}

#[test]
fn a_far_future_stamp_does_not_freeze_a_value() {
    let (mut m, _) = rig();
    let iso = |ms: i64| aregoland_core::transport::delivery::json::iso(ms);
    act(&mut m, json!({ "op": "recordSetting", "kategorie": "fsk", "payload": "frozen", "at": iso(NOW + 365 * 86_400_000) }));
    // A real change a little later than the skew window still wins.
    act(&mut m, json!({ "op": "recordSetting", "kategorie": "fsk", "payload": "real", "at": iso(NOW + 6 * 60_000) }));
    let s: Value = serde_json::from_str(ask(&m, json!({ "q": "state" })).as_str().unwrap()).unwrap();
    assert_eq!(s["settings"]["fsk"]["payload"], json!("real"));
    // The same for the profile.
    act(&mut m, json!({ "op": "recordProfile", "profile": "{\"firstName\":\"Frozen\"}", "at": iso(NOW + 365 * 86_400_000) }));
    let out = act(&mut m, json!({ "op": "recordProfile", "profile": "{\"firstName\":\"Real\"}", "at": iso(NOW + 6 * 60_000) }));
    assert_eq!(out, json!({ "ok": true, "send": true }));
}

#[test]
fn adopting_takes_the_eight_fields_and_never_a_grant_about_the_child() {
    let (m, _) = rig();
    let st = json!({
        "profile": { "data": { "firstName": " Mia ", "lastName": "", "updatedAt": "2099-01-01T00:00:00.000Z", "reportOnly": true, "isAdmin": true }, "at": "2026-11-03T10:00:00.000Z" },
        "settings": { "fsk": { "payload": 5, "at": "2026-11-03T10:00:00.000Z" }, "language": { "payload": "de", "at": "soon" } },
        "contacts": { "KID": { "granted": true, "at": "2026-11-03T10:00:00.000Z" }, "C1": { "granted": "yes", "at": "2026-11-03T10:00:00.000Z" } }
    });
    let plan = ask(&m, json!({ "q": "adoptPlan", "child": "KID", "state": st.to_string() }));
    let data: Value = serde_json::from_str(plan["profile"]["data"].as_str().unwrap()).unwrap();
    assert_eq!(data, json!({ "firstName": " Mia ", "lastName": "" }), "only profile fields — no updatedAt, no reportOnly");
    assert_eq!(plan["profile"]["name"], json!("Mia"));
    assert_eq!(plan["settings"], json!([]), "a value that is no text and a time that is none go nowhere");
    assert_eq!(plan["contacts"], json!([]), "never a grant about the child itself, never a grant that is no yes or no");
}

#[test]
fn a_self_determined_child_moves_nothing_and_the_legacy_report_carries_set_fields_only() {
    let (mut m, store) = rig();
    store.put(&keys::AREGOLAND_GUARDIAN_LOCKS, br#"{"fsk":{"at":"2026-11-03T10:00:00.000Z"}}"#).unwrap();
    let needs = ask(&m, json!({ "q": "migrateNeeds", "child": true, "guardians": 1, "selfDetermined": true }));
    assert_eq!(needs, json!({ "skip": "self" }));
    act(&mut m, json!({ "op": "migrate", "child": true, "guardians": 1, "selfDetermined": true, "settings": { "fsk": "{}" }, "contacts": "[]" }));
    assert!(store.get(&keys::AREGOLAND_CHILD_GUARDIAN_STATE).unwrap().is_none(), "nothing moved");
    assert_eq!(store.get(&keys::AREGOLAND_CHILD_GUARDIAN_STATE_MIGRATED).unwrap(), Some(b"1".to_vec()));
    let r = ask(&m, json!({ "q": "reportBody", "stored": r#"{"firstName":"Alt","lastName":"","nickname":null,"status":"hi","isAdmin":true,"updatedAt":"x"}"# }));
    assert_eq!(r["body"], json!(r#"{"firstName":"Alt","status":"hi","updatedAt":"1970-01-01T00:00:00.001Z","reportOnly":true}"#));
    assert_eq!(ask(&m, json!({ "q": "reportBody", "stored": r#"{"lastName":"","isAdmin":true}"# })), Value::Null);
}
