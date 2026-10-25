//! Attacks on the Nest sign-in (3835k, card 10): once a Nest signed, no later
//! answer — a health call someone in between rewrote, a lost store read —
//! brings the clear token back to it; and a signature never carries the
//! token itself.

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

#[test]
fn a_nest_that_signed_never_gets_the_token_again() {
    let mut m = model();
    assert_eq!(plan(&m, 0), "ask");
    m.act(Card::Cloud, json!({ "nestAuth": { "op": "health", "origin": NEST, "now": 0, "outcome": "ok", "body": "{\"sig\":1}" } })).unwrap();
    // Later, far beyond the 10 minutes an old Nest is trusted for, nobody is asked.
    for now in [1, 11 * 60_000, 86_400_000] {
        assert_eq!(plan(&m, now), "signs", "the signing Nest is asked again at {now}");
    }
    // Even a „no“ (rewritten on the way) changes nothing once it was stored.
    let d = m.act(Card::Cloud, json!({ "nestAuth": { "op": "health", "origin": NEST, "now": 5, "outcome": "ok", "body": "{\"ok\":true}" } })).unwrap();
    assert_eq!(plan(&m, 6), "signs", "a later „no“ brought the token back ({d})");
}

#[test]
fn a_signature_never_carries_the_token() {
    let m = model();
    let sig = m.query(Card::Cloud, json!({ "nestAuth": { "q": "signature", "origin": NEST, "token": "SECRET-TOKEN", "method": "GET", "target": "/nest/settings", "now": 1 } })).unwrap();
    let sig = sig.as_str().unwrap();
    assert!(sig.starts_with("Nest-Sig t=1,s="), "{sig}");
    assert!(!sig.contains("SECRET"), "the token went out: {sig}");
}
