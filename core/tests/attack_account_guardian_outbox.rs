//! Attacks on the account card's guardian outbox part (3900q): what the
//! guardian holds for his child must not be ended or bent by forged,
//! replayed or foreign input — a receipt under another device's key, for
//! another package or another child, a changed refusal, a contradicted one,
//! junk planted in the list, a pull resend hammered, a refusal without the
//! sender's proof, malformed calls.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    now: Arc<AtomicI64>,
    v: Value,
}

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/account-guardian-outbox.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// A rig standing where the vectors stood just before step `label`.
fn rig_before(label: &str) -> (Rig, Value) {
    let v = vectors();
    let steps = v["steps"].as_array().unwrap().clone();
    let i = steps.iter().position(|s| s["label"] == json!(label)).unwrap_or_else(|| panic!("{label}"));
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(steps[i]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    if let Some(t) = steps[i - 1]["store"].as_str() {
        store.put(&keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES, t.as_bytes()).unwrap();
    }
    let step = steps[i].clone();
    (Rig { m: AppModel::new(cx), store, now, v }, step)
}

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Account, json!({ "guardianOutbox": q })).unwrap()
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Account, json!({ "guardianOutbox": a })).unwrap()["answer"].clone()
    }
    fn stored(&self) -> Option<String> {
        self.store.get(&keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
}

#[test]
fn a_receipt_under_another_key_or_for_another_child_ends_nothing() {
    let (mut r, step) = rig_before("genuine, this package");
    let genuine = step["ret"]["handled"].clone();
    let before = r.stored();
    let other = r.v["other"].clone();
    for (k, x) in [("child_public_key_jwk", other["key"].clone()), ("child_id", other["id"].clone()), ("key", json!("setting:allow_links")), ("timestamp", json!("2026-10-31T23:00:00.000Z")), ("signature", json!("AAAA"))] {
        let mut m = genuine.clone();
        m[k] = x;
        let out = r.act(json!({ "op": "ack", "message": m }));
        assert_ne!(out["outcome"], json!("acked"), "{k}");
        assert_eq!(r.stored(), before, "{k}: nothing removed");
    }
    assert_eq!(r.act(json!({ "op": "ack", "message": genuine }))["outcome"], json!("acked"));
}

#[test]
fn an_old_receipt_does_not_end_a_newer_package() {
    let (mut r, step) = rig_before("genuine, this package");
    let mut old = step["ret"]["handled"].clone();
    // The package it was for is gone; the guardian now holds a newer one under the same key.
    old["delivery_at"] = json!("1");
    assert_eq!(r.act(json!({ "op": "ack", "message": old }))["outcome"], json!("ack_bad_signature"), "the stamp is signed");
    let (mut r, step) = rig_before("old form, older than the package: a replay");
    let m = step["ret"]["handled"].clone();
    assert_eq!(r.act(json!({ "op": "ack", "message": m }))["outcome"], json!("ack_replay"));
}

#[test]
fn a_changed_or_contradicted_refusal_marks_nothing() {
    let (mut r, step) = rig_before("unsigned, and it is unsigned");
    let genuine = step["ret"]["handled"].clone();
    let before = r.stored();
    for (k, x) in [("reason", json!("unreadable")), ("delivery_at", json!("12")), ("child_public_key_jwk", r.v["other"]["key"].clone()), ("key", json!("contact:c1"))] {
        let mut m = genuine.clone();
        m[k] = x;
        assert_eq!(r.act(json!({ "op": "refusal", "message": m }))["marked"], json!(false), "{k}");
        assert_eq!(r.stored(), before, "{k}");
    }
    assert_eq!(r.act(json!({ "op": "refusal", "message": genuine.clone() }))["marked"], json!(true));
    // Once refused, the same refusal again changes nothing.
    let after = r.stored();
    assert_eq!(r.act(json!({ "op": "refusal", "message": genuine }))["marked"], json!(false));
    assert_eq!(r.stored(), after);
    let (mut r, step) = rig_before("unsigned, but it is signed");
    assert_eq!(r.act(json!({ "op": "refusal", "message": step["ret"]["handled"] }))["outcome"], json!("refusal_contradicted · unsigned"));
}

#[test]
fn junk_in_the_list_never_counts() {
    let (mut r, _) = rig_before("unsigned, and it is unsigned");
    let t = 1_793_448_000_000i64;
    r.store.put(&keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES, format!(r#"[{{"childId":"k","key":"setting:x","message":null,"createdAt":1}},{{"childId":5,"key":"setting:x","message":{{}}}},"x",null,{{"childId":"k","key":"__proto__","message":{{"a":1}},"createdAt":{t}}}]"#).as_bytes()).unwrap();
    r.now.store(t + 60_000, Ordering::SeqCst);
    assert_eq!(r.ask(json!({ "q": "waiting", "devices": ["k"], "prefix": "setting:", "keysOnly": true })), json!([]));
    assert_eq!(r.ask(json!({ "q": "held", "devices": ["k"], "prefix": "" })), json!(["__proto__"]));
    r.act(json!({ "op": "enqueue", "child": "k", "key": "constructor", "message": "{\"type\":\"x\"}" }));
    let items: Value = serde_json::from_str(r.ask(json!({ "q": "items" })).as_str().unwrap()).unwrap();
    assert_eq!(items.as_array().unwrap().len(), 2, "junk dropped on the next write, keys kept as plain text");
}

#[test]
fn a_hammered_pull_resend_waits_its_gap() {
    let (mut r, _) = rig_before("unsigned, and it is unsigned");
    let t = r.now.load(Ordering::SeqCst);
    let take = |r: &mut Rig| r.act(json!({ "op": "takePull", "child": "k", "key": "setting:x", "createdAt": 5 }));
    assert_eq!(take(&mut r), json!(true));
    assert_eq!(take(&mut r), json!(false));
    r.now.store(t + 59_999, Ordering::SeqCst);
    assert_eq!(take(&mut r), json!(false));
    r.now.store(t + 60_000, Ordering::SeqCst);
    assert_eq!(take(&mut r), json!(true));
    r.now.store(t + 60_000 + 119_999, Ordering::SeqCst);
    assert_eq!(take(&mut r), json!(false), "the gap doubles");
    // 256 other packages push the oldest memory out — never more kept.
    for i in 0..300 {
        r.act(json!({ "op": "takePull", "child": "k", "key": format!("s:{i}"), "createdAt": i }));
    }
    assert_eq!(take(&mut r), json!(true), "forgotten after the cap, never stuck");
}

#[test]
fn a_refusal_needs_a_guardian_or_his_proof() {
    let (mut r, _) = rig_before("unsigned, and it is unsigned");
    let base = json!({ "op": "mayRefuse", "guardianId": "g", "key": "contact:c", "deliveryAt": "123", "reason": "unsigned", "myGuardian": false, "claimed": false, "confirmed": true });
    assert!(r.act(base.clone()).is_null(), "not one of mine");
    let mut nmg = base.clone();
    nmg["reason"] = json!("not_my_guardian");
    assert!(r.act(nmg.clone()).is_null(), "no proof");
    nmg["proof"] = json!({ "jwk": r.v["other"]["key"], "signature": "AAAA", "signedData": "x" });
    assert!(r.act(nmg).is_null(), "a proof that is no proof");
    for (k, x) in [("deliveryAt", json!("x")), ("deliveryAt", json!("12345678901234567")), ("guardianId", json!(5)), ("reason", json!("bored"))] {
        let mut a = base.clone();
        a["myGuardian"] = json!(true);
        a[k] = x;
        assert!(r.act(a).is_null(), "{k}");
    }
    let mut ok = base;
    ok["myGuardian"] = json!(true);
    let may = r.act(ok.clone());
    assert!(!may.is_null());
    r.act(json!({ "op": "refusalSent", "once": may["once"] }));
    assert!(r.act(ok).is_null(), "the one-minute brake");
}

#[test]
fn malformed_calls_are_refused_at_the_border() {
    let (r, _) = rig_before("unsigned, and it is unsigned");
    let mut r = r;
    assert!(r.m.act(Card::Account, json!({ "guardianOutbox": { "op": "enqueue", "child": "k", "key": "x", "message": "{not json" } })).is_err());
    assert!(r.m.act(Card::Account, json!({ "guardianOutbox": { "op": "markRefused", "child": "k", "key": "x", "createdAt": "5" } })).is_err());
    assert!(r.m.query(Card::Account, json!({ "guardianOutbox": { "q": "waiting", "devices": ["k"], "prefix": "" } })).is_err());
    assert!(r.m.act(Card::Account, json!({ "guardianOutbox": { "op": "ack" } })).is_err());
    assert_eq!(r.act(json!({ "op": "enqueue", "child": "", "key": "x", "message": "{}" })), Value::Null);
    assert_eq!(r.act(json!({ "op": "ack", "message": 5 }))["outcome"], json!("ignored"));
}
