//! The house cloud's folder keys and delegation against the web app's
//! vectors (house-keys.json, 3835cr card 10; writer
//! `scripts/native-shared/vectors/house-keys.ts`, written before the web ran
//! them on the core): every rule answers as the web did — the cache's
//! decisions and the latest generation, the verdicts on arriving key and
//! delegation messages, recipients, the new member's skips, the catch-up
//! targets, the grant rules and the founder's delegation choice in its store.
//! The real caches (IndexedDB) and the wraps are the web's; the web run
//! through the adapter holds them to the same file.

use std::sync::Arc;

use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-keys.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn new(now: i64) -> Rig {
        let store = Arc::new(MemoryStore::default());
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(now) });
        Rig { m, store }
    }
    fn ask(&self, mut q: Value, name: &str) -> Value {
        q["q"] = json!(name);
        self.m.query(Card::Cloud, json!({ "houseKeys": q })).unwrap()
    }
}

/// The web's `JSON.stringify` of a verdict, as the core answers it.
fn same_json(text: &Value, got: &Value) -> bool {
    serde_json::from_str::<Value>(text.as_str().unwrap()).unwrap() == *got
}

#[test]
fn folder_key_rules() {
    let v = vectors();
    let r = Rig::new(v["now"].as_i64().unwrap());
    for c in v["decisions"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "existing": c["existing"], "trust": c["trust"] }), "cacheDecision"), c["ret"], "decision: {}", c["name"]);
    }
    for c in v["latest"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "rows": c["rows"] }), "pickLatest"), c["ret"], "latest: {}", c["name"]);
    }
    for c in v["recipients"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "ids": c["ids"], "distributor": c["distributor"] }), "keyRecipients"), c["ret"]);
    }
    for c in v["skips"].as_array().unwrap() {
        let q = json!({ "restricted": c["restricted"], "hasMarker": c["hasMarker"], "setBy": c["setBy"], "founderDeviceId": c["founderDeviceId"], "setterIsAuthority": c["setterIsAuthority"] });
        assert_eq!(r.ask(q, "skipForNewMember"), c["ret"], "skip: {c}");
    }
    for c in v["targets"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "founderId": c["founder"], "admins": c["admins"], "me": c["me"] }), "requestTargets"), c["ret"], "targets: {}", c["name"]);
    }
    for c in v["verdicts"].as_array().unwrap() {
        let q = json!({ "message": c["message"], "envelopeSpaceId": c["space"], "sender": c["sender"], "me": v["me"],
            "senderIsMember": c["member"], "senderIsAuthority": c["authority"], "now": v["now"] });
        let got = r.ask(q, "keyVerdict");
        assert!(same_json(&c["ret"], &got), "verdict {}: {got} vs {}", c["name"], c["ret"]);
    }
}

#[test]
fn delegation_rules_and_the_founders_choice() {
    let v = vectors();
    let r = Rig::new(v["now"].as_i64().unwrap());
    let me = &v["me"];
    for c in v["cacheable"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "grant": c["grant"] }), "grantCacheable"), c["ret"], "cacheable: {}", c["name"]);
    }
    for c in v["replaces"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "existing": c["existing"], "grant": c["grant"] }), "grantReplaces"), c["ret"], "replaces: {}", c["name"]);
    }
    for c in v["caps"].as_array().unwrap() {
        let caps: Value = serde_json::from_str(c["caps"].as_str().unwrap_or("null")).unwrap();
        assert_eq!(r.ask(json!({ "caps": caps }), "capabilities"), c["ret"], "caps {}", c["caps"]);
    }
    for c in v["grantRecipients"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "ids": c["ids"], "distributor": c["founder"] }), "keyRecipients"), c["ret"]);
    }
    for c in v["allows"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "roles": c["roles"], "requesterRoles": c["requester"] }), "policyAllows"), c["ret"], "allows: {}", c["name"]);
    }
    for c in v["fits"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "grant": c["grant"], "message": c["message"], "me": me }), "grantFits"), c["ret"], "fits: {}", c["name"]);
    }
    for c in v["dverdicts"].as_array().unwrap() {
        let got = r.ask(json!({ "message": c["message"], "envelope": c["envelope"], "me": me, "senderIsMember": c["member"] }), "delegationVerdict");
        assert!(same_json(&c["ret"], &got), "delegation verdict {}: {got} vs {}", c["name"], c["ret"]);
    }
    let space = v["space"].as_str().unwrap();
    let key = aregoland_core::doors::families::AREGOLAND_SPACE_DELEGATION_.key(space);
    for c in v["policies"].as_array().unwrap() {
        r.store.put(&key, c["text"].as_str().unwrap().as_bytes()).unwrap();
        let got = r.ask(json!({ "spaceId": space }), "policy");
        let want = if c["ret"] == "null" { Value::Null } else { c["ret"].clone() };
        assert_eq!(got, want, "policy {}", c["text"]);
    }
    r.store.remove(&key).unwrap();
    assert_eq!(r.ask(json!({ "spaceId": space }), "policy"), Value::Null);
    assert_eq!(v["policyMissing"], "null");
    let mut r = r;
    let saved = r.m.act(Card::Cloud, json!({ "houseKeys": { "op": "savePolicy", "spaceId": space,
        "policy": r#"{"roles":["admin"],"issuedDeviceIds":[],"lastIssuedAt":"2026-10-21T12:00:00.000Z","expiresAt":1792584001000}"# } }));
    assert!(saved.is_ok());
    assert_eq!(r.store.get(&key).unwrap().map(|b| String::from_utf8(b).unwrap()), v["policySaved"].as_str().map(str::to_string));
    r.m.act(Card::Cloud, json!({ "houseKeys": { "op": "clearPolicy", "spaceId": space } })).unwrap();
    assert!(r.store.get(&key).unwrap().is_none() && v["policyCleared"].is_null());
}
