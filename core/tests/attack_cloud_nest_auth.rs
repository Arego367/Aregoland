//! Attacks on the Nest sign-in (3835k, card 10): once a Nest signed, no later
//! answer — a health call someone in between rewrote, a lost store read —
//! brings the clear token back to it; and a signature never carries the
//! token itself. 4308: once a Nest sealed, it is never asked again and no
//! answer undoes the sealing.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NEST: &str = "http://192.168.1.20:7443";

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn plan(m: &AppModel, now: i64) -> Value {
    m.query(Card::Cloud, json!({ "nestAuth": { "q": "plan", "origin": NEST, "now": now } })).unwrap()
}

fn health(m: &mut AppModel, now: i64, body: &str) -> Value {
    m.act(Card::Cloud, json!({ "nestAuth": { "op": "health", "origin": NEST, "now": now, "outcome": "ok", "body": body } })).unwrap()
}

#[test]
fn a_nest_that_signed_never_gets_the_token_again() {
    let mut m = model();
    assert_eq!(plan(&m, 0), "ask");
    health(&mut m, 0, "{\"sig\":1}");
    // Later, far beyond the 10 minutes an old Nest is trusted for, the token
    // never comes back. 4308: a signing Nest not known to seal is asked its
    // health again (for `seal`) — whatever it answers, it is signed.
    for now in [1, 11 * 60_000, 86_400_000] {
        assert_ne!(plan(&m, now), "bearer", "the signing Nest got the token at {now}");
    }
    assert_eq!(plan(&m, 1), "signs", "within 10 minutes nobody is asked");
    // Even a „no“ (rewritten on the way) changes nothing once it was stored.
    for body in ["{\"ok\":true}", "{\"sig\":0}", "{\"seal\":1}"] {
        let d = health(&mut m, 11 * 60_000, body);
        assert_eq!(d["signs"], true, "a later {body} brought the token back ({d})");
    }
}

#[test]
fn a_first_contact_never_gets_the_token() {
    // 5124: an origin this device never saw sign (new device, new home
    // address) — whoever answers its plain health without `sig` (spoofed on
    // the home network) must not get the clear token.
    let mut m = model();
    for body in ["{\"ok\":true}", "{\"sig\":0}", "{}", "[1]"] {
        let d = health(&mut m, 0, body);
        assert_eq!(d["signs"], true, "a first {body} brought the token out ({d})");
    }
    for now in [0, 1, 9 * 60_000, 11 * 60_000] {
        assert_ne!(plan(&m, now), "bearer", "the first-contact Nest got the token at {now}");
    }
    assert_eq!(plan(&m, 1), "signs", "within 10 minutes of a „no“ nobody is asked, it is signed");
}

#[test]
fn a_nest_that_sealed_is_never_asked_again() {
    let mut m = model();
    health(&mut m, 0, "{\"sig\":1,\"seal\":1}");
    let seals = |m: &AppModel| m.query(Card::Cloud, json!({ "nestAuth": { "q": "seals", "origin": NEST, "now": 0 } })).unwrap();
    assert_eq!(seals(&m), true);
    // No health is asked again, so nobody in between can talk it out of sealing.
    for now in [1, 11 * 60_000, 86_400_000] {
        assert_eq!(plan(&m, now), "signs", "the sealing Nest is asked again at {now}");
    }
    // A rewritten answer that does reach the core changes nothing either.
    health(&mut m, 5, "{\"sig\":1}");
    health(&mut m, 6, "{\"ok\":true}");
    assert_eq!(seals(&m), true, "a later answer undid the sealing");
}

#[test]
fn a_first_contact_never_goes_plain() {
    // 5130: whatever answers the plain health at an address this device never
    // saw seal — no `seal`, no `sig`, nothing readable, nothing at all — the
    // request still goes inside the envelope.
    let seals = |m: &AppModel| m.query(Card::Cloud, json!({ "nestAuth": { "q": "seals", "origin": NEST, "now": 0 } })).unwrap();
    assert_eq!(seals(&model()), true, "a never-asked Nest got a plain request");
    for body in ["{\"sig\":1}", "{\"ok\":true}", "{\"sig\":1,\"seal\":0}", "not json"] {
        let mut m = model();
        health(&mut m, 0, body);
        assert_eq!(seals(&m), true, "a first {body} talked the device out of sealing");
    }
}

#[test]
fn a_signature_never_carries_the_token() {
    let m = model();
    let sig = m.query(Card::Cloud, json!({ "nestAuth": { "q": "signature", "origin": NEST, "token": "SECRET-TOKEN", "method": "GET", "target": "/nest/settings", "now": 1 } })).unwrap();
    let sig = sig.as_str().unwrap();
    assert!(sig.starts_with("Nest-Sig t=1,s="), "{sig}");
    assert!(!sig.contains("SECRET"), "the token went out: {sig}");
}
