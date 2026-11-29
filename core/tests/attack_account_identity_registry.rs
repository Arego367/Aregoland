//! Attacks on the account card's identity registry (cover 4455 piece 5457).
//! What an attacker controls: the identity list and the bindings another own
//! device sends (the pot), a pair room's id (the peer's device id is half of
//! it), a hello and a sealed key gift on the device sync, and the shape of a
//! question.
//!
//! * A record or a binding of the wrong shape never survives a read or a
//!   write; a stored record cannot smuggle members past the cleaning.
//! * Another device's bindings cannot take a place another identity holds.
//! * Only a known identity binds a place, one place has one identity.
//! * A Haus bound to the active identity, or to a profile whose keys are not
//!   here, speaks as the page — never under a wrong key.
//! * A room of an own identity without keys here: nobody speaks, never the
//!   page; a room id that is no text is refused.
//! * A hello with the same key is a sibling, but a newer key never replaces
//!   the older one; a gift that is no key, or a newer one, is refused; a
//!   hidden identity and the separated page say nothing.
//! * Unknown variants and members are refused.

use std::sync::Arc;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

const PAGE: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const P: &str = "b2b2b2b2b2b2b2b2b2b2b2b2";
const R: &str = "d4d4d4d4d4d4d4d4d4d4d4d4";
const X: &str = "f6f6f6f6f6f6f6f6f6f6f6f6";

fn ask(q: &str, mut body: Value) -> Result<Value, CoreError> {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    body["q"] = json!(q);
    AppModel::new(cx).query(Card::Account, json!({ "identityRegistry": body }))
}

fn get(q: &str, body: Value) -> Value {
    ask(q, body).unwrap()
}

fn text(v: &Value) -> Value {
    v.as_str().map_or(Value::Null, |s| Jv::parse(s).unwrap().to_value())
}

fn rec(id: &str, devices: &[&str], hidden: bool) -> Value {
    json!({ "id": id, "deviceIds": devices, "alId": null, "nickname": id, "avatar": null, "createdAt": "", "hidden": hidden, "updatedAt": "", "leftAt": null })
}

/// The page, profile P with keys here, profile R without, hidden H.
fn here(active: Option<&str>) -> String {
    json!({
        "active": active,
        "identities": [rec("profile-P", &[P], false), rec("profile-R", &[R], false), rec("profile-H", &[X], true)],
        "bindings": [
            { "identityId": "profile-P", "kind": "haus", "ref": "space-P" },
            { "identityId": "profile-R", "kind": "haus", "ref": "space-R" },
            { "identityId": "profile-gone", "kind": "haus", "ref": "space-gone" },
        ],
        "keys": [["profile-P", P], ["profile-broken", null]],
    })
    .to_string()
}

#[test]
fn a_stored_record_cannot_smuggle_members_or_shapes() {
    let list = json!([
        { "id": "x", "deviceIds": [P, 5, ""], "nickname": "N", "role": "founder", "isMainDevice": true, "fields": { "firstName": "A", "admin": true } },
        { "id": "", "deviceIds": [], "nickname": "leer" },
        { "id": "y", "deviceIds": "all", "nickname": "Y" },
    ])
    .to_string();
    let out = text(&get("list", json!({ "list": list })));
    assert_eq!(out.as_array().unwrap().len(), 1);
    let r = &out[0];
    assert!(r.get("role").is_none() && r.get("isMainDevice").is_none(), "{r}");
    assert_eq!(r["deviceIds"], json!([P]));
    assert_eq!(r["fields"], json!({ "firstName": "A" }));
    // A put takes the cleaned list: the broken entries do not come back with it.
    let next = text(&get("put", json!({ "list": list, "record": rec("z", &[], false).to_string(), "order": [], "keep": false, "now": "t" })));
    assert_eq!(next.as_array().unwrap().iter().map(|r| r["id"].clone()).collect::<Vec<_>>(), vec![json!("x"), json!("z")]);
}

#[test]
fn another_devices_bindings_cannot_take_a_held_place() {
    let list = json!([{ "identityId": "profile-R", "kind": "haus", "ref": "space-R" }]).to_string();
    let incoming = json!([{ "kind": "haus", "ref": "space-R" }, { "kind": "haus", "ref": "space-new" }]).to_string();
    let next = text(&get("replace", json!({ "list": list, "identity": "profile-P", "incoming": incoming })));
    assert_eq!(next, json!([
        { "identityId": "profile-R", "kind": "haus", "ref": "space-R" },
        { "identityId": "profile-P", "kind": "haus", "ref": "space-new" },
    ]));
    assert!(matches!(ask("replace", json!({ "list": list, "identity": "profile-P", "incoming": "{}" })), Err(CoreError::Refused("identity-type-error"))));
}

#[test]
fn only_a_known_identity_binds_and_one_place_has_one() {
    let ids = json!([rec("profile-P", &[P], false), rec("profile-R", &[R], false)]).to_string();
    let binds = json!([{ "identityId": "profile-R", "kind": "haus", "ref": "space-1" }]).to_string();
    assert!(get("bind", json!({ "identities": ids, "bindings": binds, "identity": "profile-evil", "kind": "haus", "ref": "space-1" })).is_null());
    let plan = get("bind", json!({ "identities": ids, "bindings": binds, "identity": "profile-P", "kind": "haus", "ref": "space-1" }));
    assert_eq!(text(&plan["bindings"]), json!([{ "identityId": "profile-P", "kind": "haus", "ref": "space-1" }]));
    assert_eq!(text(&plan["touch"]), json!("profile-R"), "the identity that held it is stamped");
}

#[test]
fn a_haus_never_speaks_under_a_wrong_key() {
    assert_eq!(get("haus", json!({ "here": here(None), "space": "space-P" })), json!(0));
    for space in ["space-R", "space-gone", "space-none"] {
        assert_eq!(get("haus", json!({ "here": here(None), "space": space })), json!("page"), "{space}");
    }
    // The active identity is the page's own.
    assert_eq!(get("haus", json!({ "here": here(Some("profile-P")), "space": "space-P" })), json!("page"));
}

#[test]
fn a_room_of_an_own_identity_without_keys_is_nobodys() {
    let page = json!(PAGE);
    assert_eq!(get("room", json!({ "here": here(None), "page": page, "room": format!("{X}:{R}") })), Value::Null);
    assert_eq!(get("room", json!({ "here": here(None), "page": page, "room": format!("{R}:{P}") })), json!(0));
    assert_eq!(get("room", json!({ "here": here(None), "page": page, "room": format!("{PAGE}:{P}") })), json!("page"));
    assert!(matches!(ask("room", json!({ "here": here(None), "page": page, "room": 5 })), Err(CoreError::Refused("identity-type-error"))));
    assert_eq!(get("ownDevice", json!({ "here": here(None), "device": R })), json!(true));
    assert_eq!(get("ownDevice", json!({ "here": here(None), "device": PAGE })), json!(false));
}

const OLD: &str = r#"{"kty":"EC","crv":"P-256","x":"o","y":"o"}"#;
const NEW: &str = r#"{"kty":"EC","crv":"P-256","x":"n","y":"n"}"#;

fn keys_with(pub_: &str) -> String {
    let p: Value = serde_json::from_str(pub_).unwrap();
    json!({ "identityId": "profile-P", "deviceId": P, "accountKey": { "publicKeyJwk": p, "privateKeyJwk": { "d": "k" }, "createdAt": "t" }, "siblingCerts": [] }).to_string()
}

#[test]
fn a_newer_key_never_replaces_the_older() {
    let local = text(&json!(keys_with(OLD)))["accountKey"].to_string();
    let hello = |pub_: &str| json!({ "kind": "hello", "identityId": "profile-P", "deviceId": X, "publicKeyJwk": {}, "accountKeyJwk": serde_json::from_str::<Value>(pub_).unwrap(), "createdAt": "t", "cert": "c" }).to_string();
    let newer = get("hello", json!({ "keys": keys_with(OLD), "local": local, "hello": hello(NEW), "helloAt": 2, "localAt": 1 }));
    assert_eq!(newer, json!({ "outcome": "gave" }), "mine is older: it goes to them");
    let same = get("hello", json!({ "keys": keys_with(OLD), "local": local, "hello": hello(OLD), "helloAt": 2, "localAt": 1 }));
    assert_eq!(same["outcome"], json!("kept"));
    let gift = |pub_: &str| json!({ "publicKeyJwk": serde_json::from_str::<Value>(pub_).unwrap(), "privateKeyJwk": { "d": "n" }, "createdAt": "t" }).to_string();
    assert!(get("gift", json!({ "keys": keys_with(OLD), "incoming": gift(NEW), "incomingAt": 2, "localAt": 1 })).is_null());
    assert!(get("gift", json!({ "keys": keys_with(OLD), "incoming": r#"{"publicKeyJwk":{},"privateKeyJwk":{}}"#, "incomingAt": 0, "localAt": 1 })).is_null());
    assert!(!get("gift", json!({ "keys": keys_with(NEW), "incoming": gift(OLD), "incomingAt": 1, "localAt": 2 })).is_null());
    // Without a time the smaller public form wins: "n" < "o".
    assert!(get("gift", json!({ "keys": keys_with(NEW), "incoming": gift(OLD), "incomingAt": "NaN", "localAt": 2 })).is_null());
    assert!(!get("gift", json!({ "keys": keys_with(OLD), "incoming": gift(NEW), "incomingAt": "NaN", "localAt": 2 })).is_null());
}

#[test]
fn hidden_identities_and_the_separated_page_say_nothing() {
    assert_eq!(get("speaks", json!({ "here": here(None), "identity": "profile-P" })), json!(true));
    assert_eq!(get("speaks", json!({ "here": here(None), "identity": "profile-H" })), json!(false));
    assert_eq!(get("speaks", json!({ "here": here(Some("profile-P")), "identity": "profile-R" })), json!(false));
}

#[test]
fn unknown_variants_and_members_are_refused() {
    assert!(ask("steal", json!({})).is_err());
    assert!(ask("list", json!({ "list": "[]", "extra": 1 })).is_err());
    assert!(ask("haus", json!({ "space": "s" })).is_err());
}
