//! Attacks on the account card's child consent part (3900c): a second
//! guardian is only linked with the first one's signed yes, so that yes must
//! not be forged, carried over or lent — a request under another child's key,
//! a request for another guardian or one long past, a consent signed for
//! another request or by a key that is not the guardian's, a decline turned
//! into a consent; and a one-time ticket must stay one child's: claimed by
//! another, after its time, in another shape, from a broken store.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::crypto::P256Secret;
use aregoland_core::doors::keys;
use aregoland_core::formats::account::{device_id, public_jwk, sign_data};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const TTL: f64 = 24.0 * 60.0 * 60.0 * 1000.0;
const NOW: i64 = 1_793_556_000_000; // 2026-11-01T18:00:00Z
const TS: &str = "2026-11-01T18:00:00.000Z";

struct Who {
    key: P256Secret,
    id: String,
}

fn who() -> Who {
    let key = P256Secret::generate().unwrap();
    let id = device_id(&key.public());
    Who { key, id }
}

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    now: Arc<AtomicI64>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(NOW));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now }
}

impl Rig {
    fn ask(&self, q: Value) -> Result<Value, String> {
        self.m.query(Card::Account, json!({ "childConsent": q })).map_err(|e| e.to_string())
    }
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "childConsent": a })).map_err(|e| e.to_string())
    }
    fn accept(&mut self, me: &str, msg: &Value) -> String {
        self.act(json!({ "op": "accept", "message": msg.to_string(), "me": me, "myChild": true, "ttl": TTL })).unwrap()["verdict"].as_str().unwrap().to_string()
    }
}

fn request(kid: &Who, signer: &Who, guardian: &str, parent: &str, ts: &str) -> Value {
    let data = format!("{}child_link_consent_request{guardian}{parent}{ts}", kid.id);
    json!({ "guardian_id": guardian, "child_id": kid.id, "parent_id": parent, "child_timestamp": ts, "signature": sign_data(&signer.key, &data), "child_public_key_jwk": public_jwk(&signer.key.public()) })
}

fn answer(kind: &str, guardian: &Who, key: &Who, kid: &str, parent: &str, child_ts: &str, ts: &str) -> Value {
    let tag = if kind == "consent" { "child_link_consent" } else { "child_link_consent_declined" };
    let data = format!("{}{tag}{kid}{parent}{child_ts}{ts}", guardian.id);
    json!({ "child_id": kid, "parent_id": parent, "child_timestamp": child_ts, "guardian_id": guardian.id, "guardian_public_key_jwk": public_jwk(&key.key.public()), "signature": sign_data(&key.key, &data), "timestamp": ts })
}

#[test]
fn a_request_under_another_key_for_another_guardian_or_long_past_is_refused() {
    let (mut r, me, kid, second, evil) = (rig(), who(), who(), who(), who());
    // The evil device signs with its own key and claims to be the child.
    assert_eq!(r.accept(&me.id, &request(&kid, &evil, &me.id, &second.id, TS)), "refused");
    // A good request, but addressed to another guardian.
    assert_eq!(r.accept(&me.id, &request(&kid, &kid, &evil.id, &second.id, TS)), "refused");
    // Long past.
    assert_eq!(r.accept(&me.id, &request(&kid, &kid, &me.id, &second.id, "2026-10-30T18:00:00.000Z")), "refused");
    // The new guardian may be neither me nor the child.
    assert_eq!(r.accept(&me.id, &request(&kid, &kid, &me.id, &me.id, TS)), "refused");
    assert_eq!(r.accept(&me.id, &request(&kid, &kid, &me.id, &kid.id, TS)), "refused");
    // Not one of my children (the web says so): refused before anything else.
    let msg = request(&kid, &kid, &me.id, &second.id, TS);
    let out = r.act(json!({ "op": "accept", "message": msg.to_string(), "me": me.id, "myChild": false, "ttl": TTL })).unwrap();
    assert_eq!(out["verdict"], json!("refused"));
    assert!(r.store.get(&keys::AREGOLAND_CHILD_LINK_CONSENT_REQUESTS).unwrap().is_none(), "nothing held");
    // The real one is held once.
    assert_eq!(r.accept(&me.id, &msg), "stored");
    assert_eq!(r.accept(&me.id, &msg), "known");
}

#[test]
fn a_consent_holds_only_for_its_own_request_and_from_its_own_key() {
    let (r, me, kid, second, evil) = (rig(), who(), who(), who(), who());
    let ask = |m: &Value| r.ask(json!({ "q": "incomingConsent", "message": m, "me": kid.id, "ttl": TTL })).unwrap();
    assert!(!ask(&answer("consent", &me, &me, &kid.id, &second.id, TS, TS)).is_null(), "the real one");
    // Signed for another new guardian, presented for this one.
    let mut moved = answer("consent", &me, &me, &kid.id, &evil.id, TS, TS);
    moved["parent_id"] = json!(second.id);
    assert!(ask(&moved).is_null());
    // Signed for another child request time.
    let mut other = answer("consent", &me, &me, &kid.id, &second.id, "2026-11-01T17:00:00.000Z", TS);
    other["child_timestamp"] = json!(TS);
    assert!(ask(&other).is_null());
    // The evil key under the guardian's id.
    assert!(ask(&answer("consent", &me, &evil, &kid.id, &second.id, TS, TS)).is_null());
    // A decline turned into a consent: the strings differ, the signature does not hold.
    assert!(ask(&answer("decline", &me, &me, &kid.id, &second.id, TS, TS)).is_null());
    // The would-be guardian consenting to itself.
    assert!(ask(&answer("consent", &second, &second, &kid.id, &second.id, TS, TS)).is_null());
    // For another child.
    assert!(r.ask(json!({ "q": "incomingConsent", "message": answer("consent", &me, &me, &kid.id, &second.id, TS, TS), "me": evil.id, "ttl": TTL })).unwrap().is_null());
    // And a consent turned into a decline.
    let dec = |m: &Value| r.ask(json!({ "q": "incomingDecline", "message": m, "me": kid.id, "ttl": TTL })).unwrap();
    assert!(dec(&answer("consent", &me, &me, &kid.id, &second.id, TS, TS)).is_null());
    assert!(!dec(&answer("decline", &me, &me, &kid.id, &second.id, TS, TS)).is_null());
}

#[test]
fn a_ticket_stays_one_childs_and_expires() {
    let mut r = rig();
    r.act(json!({ "op": "issue", "ticket": "aaaaaaaaaaaa", "ttl": TTL })).unwrap();
    let claim = |r: &mut Rig, child: &str, valid: bool| r.act(json!({ "op": "claim", "ticket": "aaaaaaaaaaaa", "child": child, "valid": valid, "ttl": TTL })).unwrap()["claimed"] == json!(true);
    assert!(!claim(&mut r, "KID", false), "a ticket of the wrong shape");
    assert!(claim(&mut r, "KID", true));
    assert!(claim(&mut r, "KID", true), "the same child again (its request is resent)");
    assert!(!claim(&mut r, "EVIL", true), "a photographed ticket for another child");
    r.now.fetch_add(TTL as i64 + 1, Ordering::SeqCst);
    assert!(!claim(&mut r, "KID", true), "after its time");
    // A stored ticket planted with a future time does not count either.
    r.store.put(&keys::AREGOLAND_CHILD_LINK_TICKETS, br#"[{"ticket":"aaaaaaaaaaaa","issuedAt":9999999999999}]"#).unwrap();
    assert!(!claim(&mut r, "KID", true), "issued in the future");
    // Never more than 64 kept.
    for n in 0..80 {
        r.act(json!({ "op": "issue", "ticket": format!("{n:012x}"), "ttl": TTL })).unwrap();
    }
    let kept: Vec<Value> = serde_json::from_slice(&r.store.get(&keys::AREGOLAND_CHILD_LINK_TICKETS).unwrap().unwrap()).unwrap();
    assert_eq!(kept.len(), 64);
}

#[test]
fn a_broken_store_and_malformed_calls_are_refused() {
    let mut r = rig();
    r.store.put(&keys::AREGOLAND_CHILD_LINK_TICKETS, b"[null]").unwrap();
    assert!(r.act(json!({ "op": "claim", "ticket": "aaaaaaaaaaaa", "child": "KID", "valid": true, "ttl": TTL })).is_err(), "a null entry throws, as it did");
    r.store.put(&keys::AREGOLAND_CHILD_LINK_CONSENT_REQUESTS, b"[null]").unwrap();
    assert!(r.act(json!({ "op": "load", "ttl": TTL })).is_err());
    assert!(r.act(json!({ "op": "accept", "message": "{kaputt", "me": "M", "myChild": true, "ttl": TTL })).is_err());
    assert!(r.act(json!({ "op": "decide", "child": "K", "newParent": "P", "childTs": TS, "decision": "[" })).is_err());
    assert!(r.ask(json!({ "q": "errorKey" })).is_err());
    assert_eq!(r.ask(json!({ "q": "errorKey", "code": "<script>" })).unwrap(), json!({ "key": "qrScreen.childLinkErrGeneric", "status": true }), "an unknown code names the general text");
}
