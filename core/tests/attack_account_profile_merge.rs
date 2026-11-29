//! Attacks on the account card's profile merge (cover 4455 piece 5459).
//! What an attacker controls: the values lying in a put-away stand (a shared
//! Kreis list, an invitation, a request or a chat row another person sent
//! the profile), the names of its keys, and the shape of a question.
//!
//! * A profile's own state and its settings never merge into the page: every
//!   identity or setting key is kept aside, never unioned.
//! * A stand never overwrites the page: a plain value that differs stays the
//!   page's (the conflict keeps the stand's aside), an item of the page is
//!   never dropped, only a newer stamp on the same id replaces it.
//! * `__proto__` in a stand changes no prototype and writes no member; a
//!   value nested too deep to read is kept aside, never merged.
//! * A separated profile without its record or its device waits: nothing is
//!   planned.
//! * Converted relations always carry the profile's identity — a request or
//!   a waiting job that names another identity is re-tagged; an invitation
//!   that names whom it came to keeps that.
//! * Unknown variants and members are refused.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn ask(q: &str, mut body: Value) -> Result<Value, CoreError> {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    body["q"] = json!(q);
    AppModel::new(cx).query(Card::Account, json!({ "profileMerge": body }))
}

fn get(q: &str, body: Value) -> Value {
    ask(q, body).unwrap()
}

fn union(main: &str, stand: &str) -> (String, bool) {
    let u = get("union", json!({ "main": main, "stand": stand }));
    (u["raw"].as_str().unwrap().to_string(), u["conflict"].as_bool().unwrap())
}

fn plan(keys: &[&str], separated: bool, known: bool, identity: Option<&str>) -> Value {
    get("plan", json!({ "keys": keys, "separated": separated, "classes": ["identity", "relation", "setting", "shared", "own", "union"], "identity": identity, "keysDevice": null, "known": known, "spaces": null }))
}

fn way(p: &Value, key: &str) -> String {
    p["steps"].as_array().unwrap().iter().find(|s| s["key"] == json!(key)).unwrap()["way"].as_str().unwrap().to_string()
}

fn relation(key: &str, raw: &str) -> Value {
    get("relation", json!({ "key": key, "raw": raw, "identity": "profile-P", "device": "\"dev-P\"", "shared": true, "now": "2026-01-01T00:00:00.000Z" }))
}

#[test]
fn own_state_and_settings_are_kept_aside() {
    let keys = ["aregoland_identity", "aregoland_account_key", "aregoland_unlock_secret", "aregoland_device_seal_key", "aregoland_theme", "aregoland_dashboard_x", "aregoland.flag"];
    for separated in [true, false] {
        let p = plan(&keys, separated, true, Some(r#"{"deviceId":"dev-P"}"#));
        for k in keys {
            assert_eq!(way(&p, k), "keep", "{k} separated={separated}");
        }
    }
    // The deletion notes are the one sync key that merges (with their items).
    assert_eq!(get("classify", json!({ "key": "aregoland_sync_tombstones" })), json!("union"));
    assert_eq!(get("classify", json!({ "key": "aregoland_sync_state" })), json!("identity"));
}

#[test]
fn a_stand_never_overwrites_the_page() {
    assert_eq!(union(r#""light""#, r#""dark""#), (r#""light""#.into(), true));
    assert_eq!(union(r#"{"a":{"pin":"1234"}}"#, r#"{"a":{"pin":"0000"},"b":1}"#), (r#"{"a":{"pin":"1234"},"b":1}"#.into(), true));
    // No page item goes; the stand's newer one replaces only its own id.
    let (raw, _) = union(r#"[{"id":"a","v":1,"updatedAt":5},{"id":"b","v":1}]"#, r#"[{"id":"a","v":2,"updatedAt":9},{"id":"c"}]"#);
    assert_eq!(raw, r#"[{"id":"a","v":2,"updatedAt":9},{"id":"b","v":1},{"id":"c"}]"#);
    let (raw, _) = union(r#"[{"id":"a","v":1,"updatedAt":9}]"#, r#"[{"id":"a","v":2,"updatedAt":5}]"#);
    assert_eq!(raw, r#"[{"id":"a","v":1,"updatedAt":9}]"#);
    // A broken page value is never replaced by the stand's.
    assert_eq!(union("{", r#"{"a":1}"#), ("{".into(), true));
}

#[test]
fn proto_and_deep_values_change_nothing() {
    assert_eq!(union(r#"{"a":1}"#, r#"{"__proto__":{"admin":true}}"#), (r#"{"a":1}"#.into(), false));
    assert_eq!(union(r#"{"a":1}"#, r#"{"__proto__":"x","toString":1}"#), (r#"{"a":1}"#.into(), true));
    let kept = get("keep", json!({ "kept": "{}", "key": "__proto__", "raw": "x" }));
    assert_eq!(kept, json!("{}"));
    let deep = format!("{}1{}", "[".repeat(600), "]".repeat(600));
    assert_eq!(union("[2]", &deep), ("[2]".into(), true));
}

#[test]
fn a_separated_stand_without_its_identity_waits() {
    assert_eq!(plan(&["aregoland_contacts"], true, false, Some(r#"{"deviceId":"dev-P"}"#)), Value::Null);
    assert_eq!(plan(&["aregoland_contacts"], true, true, None), Value::Null);
    assert_eq!(plan(&["aregoland_contacts"], true, true, Some(r#"{"deviceId":""}"#)), Value::Null);
    assert!(ask("plan", json!({ "keys": [], "separated": true, "classes": [], "identity": "null", "keysDevice": null, "known": true, "spaces": null })).is_err());
}

#[test]
fn relations_carry_the_profile() {
    let r = relation("aregoland_contact_requests", r#"[{"deviceId":"x","identityId":"profile-OTHER"}]"#);
    assert_eq!(r["items"], json!(r#"[{"deviceId":"x","identityId":"profile-P"}]"#));
    let r = relation("aregoland_contact_outbox", r#"[{"targetDeviceId":"x","fromIdentityId":"profile-OTHER"}]"#);
    assert_eq!(r["items"], json!(r#"[{"targetDeviceId":"x","fromIdentityId":"profile-P"}]"#));
    let r = relation("aregoland_contacts", r#"[{"deviceId":"x","publicKeyJwk":{"kty":"EC"},"identityId":"profile-OTHER"}]"#);
    assert!(r["contacts"].as_str().unwrap().starts_with(r#"[{"identityId":"profile-P","deviceId":"x""#), "{r}");
    assert!(!r["contacts"].as_str().unwrap().contains("profile-OTHER"));
    // A 1:1 row's room without the profile's device is its pair room.
    let r = relation("aregoland_chats", r#"[{"id":"peer","roomId":"elsewhere"}]"#);
    assert!(r["saves"].as_str().unwrap().contains(r#""roomId":"dev-P:peer""#), "{r}");
    let s = get("shared", json!({ "key": "aregoland_calendar_invitations", "raw": r#"[{"id":"i","toDeviceId":"x"},{"id":"j"}]"#, "identity": "profile-P", "device": "\"dev-P\"" }));
    assert_eq!(s["raw"], json!(r#"[{"id":"i","toDeviceId":"x"},{"id":"j","toDeviceId":"dev-P"}]"#));
    let s = get("shared", json!({ "key": "aregoland_shopping_items", "raw": "[]", "identity": "profile-P", "device": "\"dev-P\"" }));
    assert_eq!(s["target"], json!("aregoland_shopping_items_id_profile-P"));
}

#[test]
fn unknown_questions_are_refused() {
    assert!(ask("merge", json!({})).is_err());
    assert!(ask("classify", json!({ "key": "a", "extra": 1 })).is_err());
    assert!(ask("union", json!({ "main": 5, "stand": "1" })).is_err());
    assert!(ask("relation", json!({ "key": "aregoland_chats", "raw": "[]", "identity": "p", "device": "{", "shared": true, "now": "" })).is_err());
}
