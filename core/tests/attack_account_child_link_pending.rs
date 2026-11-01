//! Attacks on the account card's child link pending part (3900ae): a link
//! request makes a device a child's guardian, so it must not be forged,
//! replayed or carried over — a request under another key, for another
//! guardian, with another ticket, a request confirmed in this run sent again,
//! a forged yes of the existing guardian riding along; on the child's side a
//! consent or a decline for another request, a second consent, a decline of
//! the link from a key that is not the guardian's; broken stores and
//! malformed calls.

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
const NOW: i64 = 1_793_563_200_000; // 2026-11-01T20:00:00Z
const TS: &str = "2026-11-01T20:00:00.000Z";
const TICKET: &str = "abcdef012345";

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
        self.m.query(Card::Account, json!({ "childLinkPending": q })).map_err(|e| e.to_string())
    }
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "childLinkPending": a })).map_err(|e| e.to_string())
    }
    fn issue(&mut self, t: &str) {
        self.m.act(Card::Account, json!({ "childConsent": { "op": "issue", "ticket": t, "ttl": TTL } })).unwrap();
    }
    fn accept(&mut self, me: &str, msg: &Value) -> bool {
        self.act(json!({ "op": "acceptRequest", "message": msg.to_string(), "me": me, "myChild": false, "ttl": TTL })).unwrap()["accepted"] == json!(true)
    }
    fn requests(&self) -> Vec<Value> {
        self.store.get(&keys::AREGOLAND_CHILD_LINK_REQUESTS).unwrap().map_or(Vec::new(), |b| serde_json::from_slice(&b).unwrap())
    }
}

fn link(kid: &Who, signer: &Who, parent: &str, ts: &str, ticket: &str) -> Value {
    let data = format!("{}child_link{parent}{ts}.{ticket}", kid.id);
    json!({ "type": "child_link_request", "parent_id": parent, "child_id": kid.id, "child_public_key_jwk": public_jwk(&signer.key.public()), "signature": sign_data(&signer.key, &data), "timestamp": ts, "link_ticket": ticket })
}

#[test]
fn a_forged_request_never_makes_a_guardian() {
    let (mut r, me, kid, evil) = (rig(), who(), who(), who());
    r.issue(TICKET);
    assert!(!r.accept(&me.id, &link(&kid, &evil, &me.id, TS, TICKET)), "another key under the child's id");
    assert!(!r.accept(&me.id, &link(&kid, &kid, &evil.id, TS, TICKET)), "for another guardian");
    assert!(!r.accept(&me.id, &link(&kid, &kid, &me.id, "2026-10-30T20:00:00.000Z", TICKET)), "long past");
    assert!(!r.accept(&me.id, &link(&kid, &kid, &me.id, TS, "000000000000")), "a ticket never issued");
    // Signed over one ticket, presented with another.
    let mut moved = link(&kid, &kid, &me.id, TS, TICKET);
    moved["link_ticket"] = json!("111111111111");
    assert!(!r.accept(&me.id, &moved));
    // The guardian's own device asking to be its own child.
    assert!(!r.accept(&me.id, &link(&me, &me, &me.id, TS, TICKET)));
    // One of my children already (the web says so).
    let out = r.act(json!({ "op": "acceptRequest", "message": link(&kid, &kid, &me.id, TS, TICKET).to_string(), "me": me.id, "myChild": true, "ttl": TTL })).unwrap();
    assert_eq!(out["accepted"], json!(false));
    assert!(r.requests().is_empty(), "nothing held");
    assert!(r.accept(&me.id, &link(&kid, &kid, &me.id, TS, TICKET)), "the real one");
}

#[test]
fn a_ticket_is_one_childs_and_a_confirmed_request_is_not_taken_again() {
    let (mut r, me, kid, other) = (rig(), who(), who(), who());
    r.issue(TICKET);
    assert!(r.accept(&me.id, &link(&kid, &kid, &me.id, TS, TICKET)));
    assert!(!r.accept(&me.id, &link(&other, &other, &me.id, TS, TICKET)), "the photographed ticket for another child");
    // Confirmed at the server: the same request sent again is not taken a second time.
    r.act(json!({ "op": "confirmed", "child": kid.id, "timestamp": TS })).unwrap();
    r.act(json!({ "op": "removeRequest", "child": kid.id })).unwrap();
    assert!(!r.accept(&me.id, &link(&kid, &kid, &me.id, TS, TICKET)));
    assert!(r.requests().is_empty());
}

#[test]
fn a_forged_yes_of_the_existing_guardian_does_not_ride_along() {
    let (mut r, me, kid, eg, evil) = (rig(), who(), who(), who(), who());
    r.issue(TICKET);
    let mut msg = link(&kid, &kid, &me.id, TS, TICKET);
    // Signed by an evil key under the existing guardian's id.
    let data = format!("{}child_link_consent{}{}{TS}{TS}", eg.id, kid.id, me.id);
    msg["existing_guardian_id"] = json!(eg.id);
    msg["existing_guardian_public_key_jwk"] = public_jwk(&evil.key.public());
    msg["existing_guardian_signature"] = json!(sign_data(&evil.key, &data));
    msg["existing_guardian_timestamp"] = json!(TS);
    assert!(r.accept(&me.id, &msg), "the request itself is good");
    assert!(r.requests()[0].get("consent").is_none(), "the forged yes is left out");
}

#[test]
fn a_consent_or_decline_holds_only_for_exactly_this_request() {
    let (mut r, eg) = (rig(), who());
    let entry = json!({ "parentId": "ME", "childId": "KID", "timestamp": TS, "ticket": TICKET, "signature": "s", "publicKeyJwk": {}, "consentRequests": [{ "guardianId": eg.id, "signature": "a" }] });
    r.act(json!({ "op": "save", "entry": entry.to_string() })).unwrap();
    let consent = |by: &str| json!({ "guardianId": by, "publicKeyJwk": {}, "signature": "x", "timestamp": TS }).to_string();
    let attach = |r: &mut Rig, parent: &str, by: &str, ts: Option<&str>| {
        let mut a = json!({ "op": "attach", "parent": parent, "consent": consent(by) });
        if let Some(t) = ts { a["childTs"] = json!(t); }
        r.act(a).unwrap()["attached"] == json!(true)
    };
    assert!(!attach(&mut r, "ME", "NEVER-ASKED", Some(TS)), "a guardian this child never asked");
    assert!(!attach(&mut r, "ME", &eg.id, Some("2026-10-31T20:00:00.000Z")), "an answer to an older request");
    assert!(!attach(&mut r, "OTHER", &eg.id, Some(TS)), "for another link");
    assert!(attach(&mut r, "ME", &eg.id, Some(TS)));
    assert!(!attach(&mut r, "ME", &eg.id, Some(TS)), "a second consent never replaces the first");
    // A decline after the consent changes nothing.
    assert!(r.act(json!({ "op": "consentDeclined", "parent": "ME", "guardian": eg.id, "childTs": TS })).unwrap().is_null());
    // The resent frames carry the consent and ask nobody any more.
    let frames: Vec<Value> = serde_json::from_str(r.ask(json!({ "q": "frames", "ttl": TTL })).unwrap().as_str().unwrap()).unwrap();
    assert_eq!(frames.len(), 1);
    assert_eq!(frames[0]["message"]["existing_guardian_id"], json!(eg.id));
}

#[test]
fn a_decline_of_the_link_from_another_key_is_refused() {
    let (r, parent, evil) = (rig(), who(), who());
    let data = format!("{}child_link_declined{}{TS}", parent.id, "KID");
    let msg = |key: &Who| json!({ "parent_id": parent.id, "child_id": "KID", "guardian_public_key_jwk": public_jwk(&key.key.public()), "signature": sign_data(&key.key, &data), "timestamp": TS });
    let ask = |m: &Value, me: &str| r.ask(json!({ "q": "verifyDecline", "message": m, "me": me, "ttl": TTL })).unwrap();
    assert_eq!(ask(&msg(&parent), "KID"), json!(parent.id));
    assert!(ask(&msg(&evil), "KID").is_null(), "an evil key under the guardian's id");
    assert!(ask(&msg(&parent), "OTHER-KID").is_null(), "for another child");
    r.now.fetch_add(TTL as i64 + 1, Ordering::SeqCst);
    assert!(ask(&msg(&parent), "KID").is_null(), "long past");
}

#[test]
fn broken_stores_and_malformed_calls_are_refused() {
    let mut r = rig();
    r.store.put(&keys::AREGOLAND_CHILD_LINK_PENDING, b"[null]").unwrap();
    assert!(r.act(json!({ "op": "clear", "parent": "X" })).is_err(), "a null entry throws, as it did");
    assert!(r.ask(json!({ "q": "frames", "ttl": TTL })).is_err());
    r.store.put(&keys::AREGOLAND_CHILD_LINK_REQUESTS, b"[null]").unwrap();
    assert!(r.act(json!({ "op": "loadRequests", "ttl": TTL })).is_err());
    assert!(r.act(json!({ "op": "acceptRequest", "message": "{", "me": "M", "myChild": false, "ttl": TTL })).is_err());
    assert!(r.act(json!({ "op": "save", "entry": "[" })).is_err());
    assert!(r.act(json!({ "op": "attach", "parent": "P", "consent": 5 })).is_err());
    assert_eq!(r.ask(json!({ "q": "dropsRequest", "code": "existing_guardian_consent_required" })).unwrap(), json!(false), "a refusal that can still be met keeps the request");
}
