//! Attacks on card 2's child link rules (cover 4456, piece 4456as): a sister
//! copy never replaces a newer request or one that knows more; the anchor of a
//! guardian of this account is never named for release, and none before its
//! 24 hours; the lifetime is the core's and the web cannot hand in its own; the
//! body of `/child-link` carries the consent only when there is one and never
//! a member the request did not hold; the JSON face refuses bent questions.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_794_902_400_000;
const DAY: i64 = 86_400_000;

fn rig(now: i64) -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::new());
    (AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(now) }), store)
}

fn q(m: &AppModel, b: Value) -> Value {
    m.query(Card::Account, json!({ "childLinkPending": b })).unwrap()
}

fn iso(ms: i64) -> String {
    aregoland_core::transport::delivery::json::iso(ms)
}

fn pending(store: &MemoryStore, list: Value) {
    store.put(&keys::AREGOLAND_CHILD_LINK_PENDING, list.to_string().as_bytes()).unwrap();
}

#[test]
fn a_sister_copy_never_replaces_a_newer_request_or_one_that_knows_more() {
    let (m, store) = rig(NOW);
    let mine = json!({ "parentId": "G1", "timestamp": iso(NOW - 10), "consent": { "timestamp": iso(NOW - 5) } });
    pending(&store, json!([mine.clone()]));
    let adopts = |e: Value| q(&m, json!({ "q": "adopts", "entry": e.to_string() }));
    assert_eq!(adopts(json!({ "parentId": "G1", "timestamp": iso(NOW - 20), "declinedAt": NOW })), json!(false), "older, even with a later decline");
    assert_eq!(adopts(json!({ "parentId": "G1", "timestamp": iso(NOW - 10) })), json!(false), "the same, knowing less");
    assert_eq!(adopts(mine.clone()), json!(false), "the same, knowing as much");
    assert_eq!(adopts(json!({ "parentId": ["G1"], "timestamp": iso(NOW) })), json!(false), "a guardian that is no text");
    assert_eq!(adopts(json!("G1")), json!(false), "no object");
}

#[test]
fn a_guardians_anchor_is_never_named_for_release_and_none_too_early() {
    let (mut m, store) = rig(NOW);
    pending(&store, json!([
        { "parentId": "G1", "timestamp": iso(NOW - DAY - 1) },
        { "parentId": "G2", "timestamp": iso(NOW - DAY + 1) },
        { "parentId": "G3", "timestamp": iso(NOW - DAY - 1), "anchorReleasedAt": 1 },
    ]));
    let out = q(&m, json!({ "q": "anchorRevokes", "guardians": ["G1"] }));
    assert_eq!(out, json!([["G1", true]]), "only the expired one, and marked as a guardian");
    // The lifetime is the core's: a ttl from outside is refused, not used.
    assert!(m.query(Card::Account, json!({ "childLinkPending": { "q": "dueAnchors", "ttl": 1 } })).is_err());
    assert!(m.query(Card::Account, json!({ "childLinkPending": { "q": "frames", "ttl": 1e18 } })).is_err());
    assert!(m.act(Card::Account, json!({ "childConsent": { "op": "load", "ttl": 1e18 } })).is_err());
}

#[test]
fn the_body_carries_a_consent_only_when_there_is_one() {
    let (m, _) = rig(NOW);
    let body = |req: Value, key: Option<Value>| -> Value {
        let mut b = json!({ "q": "confirmBody", "request": req.to_string(), "me": "G1", "signature": "s", "timestamp": "t" });
        if let Some(k) = key {
            b["key"] = json!(k.to_string());
        }
        serde_json::from_str(q(&m, b).as_str().unwrap()).unwrap()
    };
    let out = body(json!({ "childId": "K", "parentId": "EVIL", "consent": false, "existing_guardian_id": "X" }), None);
    assert_eq!(out, json!({ "child_id": "K", "parent_id": "G1", "guardian_signature": "s", "guardian_timestamp": "t" }), "own id, nothing smuggled");
    let out = body(json!({ "childId": "K", "consent": { "guardianId": "E" } }), Some(json!({ "kty": "EC" })));
    assert_eq!(out["existing_guardian_id"], json!("E"));
    assert_eq!(out["guardian_public_key_jwk"], json!({ "kty": "EC" }));
}

#[test]
fn the_json_face_refuses_bent_questions() {
    let (m, _) = rig(NOW);
    for b in [
        json!({ "q": "potId", "entry": "{" }),
        json!({ "q": "mirrorPlan", "mirrored": 5 }),
        json!({ "q": "adopts" }),
        json!({ "q": "anchorRevokes", "guardians": "G1" }),
        json!({ "q": "confirmBody", "request": "{}", "me": "G1", "signature": "s", "timestamp": "t", "key": "{" }),
        json!({ "q": "holds", "potId": "a", "extra": 1 }),
        json!({ "q": "updatedAt", "entry": json!({ "timestamp": 9e15 }).to_string() }),
    ] {
        assert!(m.query(Card::Account, json!({ "childLinkPending": b.clone() })).is_err(), "{b}");
    }
}
