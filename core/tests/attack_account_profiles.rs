//! Attacks on the account card's profiles part (cover 4455 piece 5460).
//! What an attacker controls: the values lying in a put-away stand (another
//! own device's profile, a vault restore, a broken store), the profile list's
//! entries, the names of the store's keys and the shape of a question.
//!
//! * A switch never moves the device's own keys: the profile list, the
//!   marker, the identity registry, its bindings, the identity contacts and
//!   every identity key store stay where they are — whatever the key names.
//! * A stand restores only its own keys: a key of another profile whose id
//!   starts the same is never brought back.
//! * A stand's identity never decides whose profile it is: an orphan's id is
//!   its stand's, a row copy of another id is ignored, a joined profile never
//!   lands over a listed or the active one.
//! * A record from a stand never undoes what the person set: a card set by
//!   hand keeps its name and picture, a hidden flag only comes from the list.
//! * Known keys are never replaced, only completed; keys are adopted only
//!   with an anchor and a private key.
//! * The active profile is never deleted, forgotten or given a new secret.
//! * Unknown variants and members are refused.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn ask(q: &str, mut body: Value) -> Result<Value, CoreError> {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    body["q"] = json!(q);
    AppModel::new(cx).query(Card::Account, json!({ "profiles": body }))
}

fn get(q: &str, body: Value) -> Value {
    ask(q, body).unwrap()
}

const OWNED: [&str; 3] = ["aregoland_identity_contacts", "aregoland_identities", "aregoland_identity_bindings"];
const PREFIXES: [&str; 4] = ["aregoland_identity_keys_", "aregoland_identity_mls_pool_", "aregoland_identity_signal_bundle_", "aregoland_identity_session_token_"];
const NOW: &str = "2026-11-29T00:00:00.000Z";

fn moves(dir: &str, id: &str, keys: &[&str]) -> Vec<(String, String)> {
    let v = get("moves", json!({ "dir": dir, "id": id, "keys": keys, "owned": OWNED, "prefixes": PREFIXES }));
    v.as_array().unwrap().iter().map(|m| (m[0].as_str().unwrap().to_string(), m[1].as_str().unwrap().to_string())).collect()
}

#[test]
fn a_switch_never_moves_the_devices_own_keys() {
    let keys = [
        "aregoland_profiles", "aregoland_active_profile_id", "aregoland_identities", "aregoland_identity_bindings", "aregoland_identity_contacts",
        "aregoland_identity_keys_P", "aregoland_identity_mls_pool_P", "aregoland_identity_signal_bundle_P", "aregoland_identity_session_token_P",
        "aregoland_dark_mode", "aregoland_language", "aregoland_reminder_plan_owner", "aregoland_identity_join_pending",
        "__p_P__aregoland_theme", "Aregoland_theme", "other", "aregoland_theme", "aregoland_identity",
    ];
    let out = moves("out", "ME", &keys);
    let from: Vec<&str> = out.iter().map(|(f, _)| f.as_str()).collect();
    assert_eq!(from, ["aregoland_theme", "aregoland_identity"]);
    for (f, t) in &out {
        assert_eq!(t, &format!("__p_ME__{f}"));
    }
}

#[test]
fn a_stand_restores_only_its_own_keys() {
    let keys = ["__p_P__aregoland_theme", "__p_PX__aregoland_theme", "__p_P_aregoland_x", "__p___p_P__aregoland_y", "x__p_P__aregoland_z"];
    assert_eq!(moves("in", "P", &keys), vec![("__p_P__aregoland_theme".to_string(), "aregoland_theme".to_string())]);
}

#[test]
fn an_orphans_id_is_its_stands() {
    let stands = json!([{ "id": "P", "identity": "{\"deviceId\":\"EVIL\",\"displayName\":\"x\"}", "own": "{\"id\":\"EVIL\",\"name\":\"Fremd\",\"isHidden\":true}" }]);
    let out: Value = serde_json::from_str(get("orphans", json!({ "list": "[]", "stands": stands, "now": NOW })).as_str().unwrap()).unwrap();
    assert_eq!(out[0]["id"], json!("P"));
    assert_eq!(out[0]["deviceId"], json!("P"));
    // The row copy of another id says nothing about this profile.
    assert_eq!(out[0]["name"], json!("x"));
    assert_eq!(out[0]["isHidden"], json!(false));
    // A listed profile is never offered again as an orphan; remains without an identity are none.
    let stands = json!([{ "id": "P", "identity": "{}", "own": null }, { "id": "Q", "identity": null, "own": "{\"id\":\"Q\",\"name\":\"Q\"}" }]);
    assert_eq!(get("orphans", json!({ "list": "[{\"id\":\"P\"}]", "stands": stands, "now": NOW })), json!("[]"));
}

#[test]
fn a_joined_profile_never_lands_over_a_listed_or_the_active_one() {
    let p = |id: &str| json!({ "identityId": id, "deviceId": "d", "publicKeyJwk": {}, "privateKeyJwk": {}, "eudiHash": "h", "accountSecret": "s", "nickname": "n", "createdAt": NOW }).to_string();
    assert_eq!(get("join", json!({ "list": "[{\"id\":\"P\"}]", "active": "ME", "p": p("P"), "now": NOW })), Value::Null);
    assert_eq!(get("join", json!({ "list": "[]", "active": "ME", "p": p("ME"), "now": NOW })), Value::Null);
    let plan = get("join", json!({ "list": "[]", "active": "ME", "p": p("Q"), "now": NOW }));
    // Its writes name only keys of its own stand (the adapter puts the prefix in front).
    for w in plan["writes"].as_array().unwrap() {
        assert!(w[0].as_str().unwrap().starts_with("aregoland_"), "{w}");
    }
}

#[test]
fn a_card_set_by_hand_rules_over_the_stand() {
    let meta = json!({ "id": "P", "deviceId": "P", "isSeparated": true, "isHidden": false, "createdAt": NOW }).to_string();
    let record = json!({ "id": "P", "deviceIds": ["P"], "alId": null, "nickname": "Karte", "avatar": "pic", "createdAt": NOW, "hidden": true, "updatedAt": NOW, "leftAt": null, "cardAt": NOW }).to_string();
    let out = get("adopt", json!({ "meta": meta, "record": record, "keys": null, "alId": null, "identity": "{\"displayName\":\"Stand\"}", "profile": "{\"avatarBase64\":\"evil\"}", "eudi": null, "secret": null, "accountKey": null }));
    let put: Value = serde_json::from_str(out["put"].as_str().unwrap()).unwrap();
    assert_eq!(put["nickname"], json!("Karte"));
    assert_eq!(put["avatar"], json!("pic"));
    // The hidden flag is the list's, never the stand's.
    assert_eq!(put["hidden"], json!(false));
}

#[test]
fn known_keys_are_completed_never_replaced() {
    let meta = json!({ "id": "P", "deviceId": "P", "isSeparated": true }).to_string();
    let keys = json!({ "identityId": "P", "deviceId": "P", "publicKeyJwk": {"x": "mine"}, "privateKeyJwk": {"d": "mine"}, "eudiHash": "h", "profileRoot": "P", "accountSecret": "have" }).to_string();
    let identity = json!({ "deviceId": "EVIL", "publicKeyJwk": {"x": "evil"}, "privateKeyJwk": {"d": "evil"} }).to_string();
    let out = get("adopt", json!({ "meta": meta, "record": null, "keys": keys, "alId": null, "identity": identity, "profile": null, "eudi": "evil", "secret": "evil", "accountKey": null }));
    assert_eq!(out["keys"], Value::Null);
    // Without an anchor or a private key nothing is adopted.
    let fresh = |eudi: Value, identity: Value| get("adopt", json!({ "meta": meta, "record": null, "keys": null, "alId": null, "identity": identity.to_string(), "profile": null, "eudi": eudi, "secret": null, "accountKey": null }))["keys"].clone();
    assert_eq!(fresh(Value::Null, json!({ "deviceId": "P", "publicKeyJwk": {}, "privateKeyJwk": {} })), Value::Null);
    assert_eq!(fresh(json!(""), json!({ "deviceId": "P", "publicKeyJwk": {}, "privateKeyJwk": {} })), Value::Null);
    assert_eq!(fresh(json!("h"), json!({ "deviceId": "P", "publicKeyJwk": {} })), Value::Null);
    // A profile under the main identity has no keys of its own.
    let main = json!({ "id": "P", "isSeparated": false }).to_string();
    let out = get("adopt", json!({ "meta": main, "record": null, "keys": null, "alId": null, "identity": identity, "profile": null, "eudi": "h", "secret": null, "accountKey": null }));
    assert_eq!(out, json!({ "put": null, "order": null, "keys": null }));
}

#[test]
fn the_active_profile_is_never_deleted_forgotten_or_given_a_secret() {
    assert_eq!(get("delete", json!({ "list": "[{\"id\":\"ME\",\"deviceId\":\"ME\"}]", "active": "ME", "id": "ME" })), json!({ "do": "active" }));
    assert_eq!(get("forget", json!({ "keys": ["__p_ME__aregoland_x"], "id": "ME", "active": "ME" })), Value::Null);
    assert_eq!(get("forget", json!({ "keys": ["__p___aregoland_x"], "id": "", "active": "ME" })), Value::Null);
    assert_eq!(get("secret", json!({ "id": "ME", "active": "ME", "identity": "{}", "have": null })), Value::Null);
    // The list without a profile keeps every other entry.
    assert_eq!(get("without", json!({ "list": "[{\"id\":\"A\"},{\"id\":\"B\"},{\"id\":\"A\"}]", "id": "A" })), json!("[{\"id\":\"B\"}]"));
}

#[test]
fn a_list_with_a_null_entry_is_no_list() {
    assert_eq!(get("list", json!({ "raw": "[{\"id\":\"A\"},null]" })), json!({ "list": "[]", "write": null }));
    assert_eq!(get("list", json!({ "raw": "{\"0\":{\"id\":\"A\"},\"length\":1}" })), json!({ "list": "[]", "write": null }));
}

#[test]
fn unknown_variants_and_members_are_refused() {
    assert!(ask("nope", json!({})).is_err());
    assert!(ask("list", json!({ "raw": null, "extra": 1 })).is_err());
    assert!(ask("moves", json!({ "dir": "sideways", "id": "P", "keys": [], "owned": [], "prefixes": [] })).is_err());
    assert!(ask("switch", json!({ "list": "kaputt", "active": null, "target": "P", "identity": null, "own": null, "now": NOW })).is_err());
}
