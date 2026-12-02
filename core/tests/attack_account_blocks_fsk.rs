//! Attacks on the account card's soft blocks and age-level action parts
//! (4455s). What an attacker controls: the blocks a server lists (a block on
//! the moderator himself, one already revoked or expired, an expiry that is
//! no time), the stored set-from-reports map, the level a page asks for, the
//! error body a server answers, the guardian list, and the shape of a question.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: f64 = 1_794_042_000_000.0;

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::new());
    (AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) }), store)
}

fn ask(m: &AppModel, part: &str, q: Value) -> Result<Value, String> {
    m.query(Card::Account, json!({ part: q })).map_err(|e| e.to_string())
}

fn block(id: &str, device: &str, set_by: &str, status: &str, expires: &str) -> Value {
    json!({ "id": id, "device_id": device, "set_by": set_by, "scope": "space-post", "scope_target": "h1", "status": status, "expires_at": expires })
}

#[test]
fn nobody_blocks_himself_and_the_store_keeps_only_live_blocks() {
    let (mut m, store) = rig();
    assert_eq!(ask(&m, "softBlocks", json!({ "q": "selfTarget", "target": "ME", "setBy": "X", "caller": "ME" })).unwrap(), json!(true));
    assert_eq!(ask(&m, "softBlocks", json!({ "q": "selfTarget", "target": "", "setBy": "", "caller": "" })).unwrap(), json!(false), "no target is no self block");
    let map = json!({
        "own": block("b1", "ME", "ME", "active", "2026-12-01T00:00:00.000Z"),
        "revoked": block("b2", "T", "ME", "revoked", "2026-12-01T00:00:00.000Z"),
        "past": block("b3", "T", "ME", "active", "2020-01-01T00:00:00.000Z"),
        "notime": block("b4", "T", "ME", "active", "bald"),
        "noid": { "status": "active", "expires_at": "2026-12-01T00:00:00.000Z" },
        "live": block("b5", "T", "ME", "active", "2026-12-01T00:00:00.000Z"),
    });
    m.act(Card::Account, json!({ "softBlocks": { "op": "saveSetFromReports", "map": map.to_string(), "now": NOW } })).unwrap();
    let stored: Value = serde_json::from_slice(&store.get(&keys::AREGOLAND_SOFT_BLOCKS_SET_FROM_REPORTS).unwrap().unwrap()).unwrap();
    assert_eq!(stored.as_object().unwrap().keys().collect::<Vec<_>>(), vec!["live"], "only the live block of another is kept");
    // A store written by hand is read through the same filter.
    store.put(&keys::AREGOLAND_SOFT_BLOCKS_SET_FROM_REPORTS, map.to_string().as_bytes()).unwrap();
    let read: Value = serde_json::from_str(ask(&m, "softBlocks", json!({ "q": "setFromReports", "now": NOW })).unwrap().as_str().unwrap()).unwrap();
    assert_eq!(read.as_object().unwrap().len(), 1);
}

#[test]
fn a_revoked_or_expired_block_never_stands() {
    let (m, _) = rig();
    let blocks = json!([block("r", "T", "M", "revoked", "2026-12-01T00:00:00.000Z"), block("e", "T", "M", "active", "2026-11-01T00:00:00.000Z")]);
    assert_eq!(ask(&m, "softBlocks", json!({ "q": "active", "blocks": blocks.to_string(), "scope": "space-post", "target": "h1", "now": NOW })).unwrap(), Value::Null);
    let other = json!([block("o", "T", "M", "active", "2026-12-01T00:00:00.000Z")]);
    assert_eq!(ask(&m, "softBlocks", json!({ "q": "active", "blocks": other.to_string(), "scope": "space-call", "target": "h1", "now": NOW })).unwrap(), Value::Null, "another scope");
}

#[test]
fn only_the_five_levels_and_the_signed_string_names_the_level() {
    let (m, _) = rig();
    for bad in [json!(7), json!("16"), json!(null), json!(16.5), json!(-0.0001), json!(0), json!(6)] {
        assert_eq!(ask(&m, "fskActions", json!({ "q": "selfSet", "device": "D", "level": bad, "timestamp": "t" })).unwrap(), json!({ "invalid": true }), "{bad}");
    }
    let a = ask(&m, "fskActions", json!({ "q": "selfSet", "device": "D", "level": 16, "timestamp": "T" })).unwrap();
    let b = ask(&m, "fskActions", json!({ "q": "selfSet", "device": "D", "level": 18, "timestamp": "T" })).unwrap();
    assert_ne!(a, b, "a signature for one level is none for another");
}

#[test]
fn consent_goes_to_every_other_guardian_and_the_anchor_never_mocks_from_12() {
    let (m, _) = rig();
    let out = ask(&m, "fskActions", json!({ "q": "consentTargets", "guardians": r#"["G1","","P",null,"G2","P"]"#, "parent": "P" })).unwrap();
    assert_eq!(out, json!(r#"["G1","G2"]"#));
    let plan = |child: bool, level: Option<f64>, has: bool| {
        let mut q = json!({ "q": "anchor", "child": child, "hasHash": has });
        if let Some(l) = level { q["level"] = json!(l); }
        ask(&m, "fskActions", q).unwrap()
    };
    assert_eq!(plan(false, None, false), json!("none"));
    assert_eq!(plan(true, Some(12.0), false), json!("none"), "from 12 the anchor comes only through EUDI");
    assert_eq!(plan(true, Some(6.0), true), json!("check"));
    assert_eq!(plan(true, None, false), json!("create"));
}

#[test]
fn malformed_questions_are_refused() {
    let (m, _) = rig();
    assert!(ask(&m, "softBlocks", json!({ "q": "active", "blocks": "[", "scope": "s", "target": "t", "now": NOW })).is_err());
    assert!(ask(&m, "softBlocks", json!({ "q": "active", "blocks": "[null]", "scope": "s", "target": "t", "now": NOW })).is_err(), "`null.scope` throws");
    assert!(ask(&m, "softBlocks", json!({ "q": "canonSet", "caller": "c" })).is_err());
    assert!(ask(&m, "fskActions", json!({ "q": "anchor", "child": "yes", "hasHash": false })).is_err());
    assert!(ask(&m, "fskActions", json!({ "q": "httpError", "status": 500, "body": "{" })).is_err());
}
