//! Attacks on the account card's identity places (cover 4455 piece 5456).
//! What an attacker controls: the ids a shared item names (the sender's word),
//! the device lists a group's members carry, a conversation id and a row's
//! members, the stored identity contacts and the contact being saved, and the
//! shape of a question.
//!
//! * A sender cannot make an item speak as one of my profiles while it also
//!   names my page, nor as one of two profiles it names; an `arrivedAs` that
//!   is no profile's speaks as the page.
//! * A group that knew me as a profile whose keys are not here gets nobody —
//!   never the page; a binding to an identity that is gone decides nothing.
//! * A hidden identity's rows stay hidden by every mark; a short id never
//!   becomes a marker that matches everything; an odd row id is refused.
//! * An own device is never stored as a profile contact; broken entries do
//!   not survive a write; the first `addedAt` cannot be overwritten.
//! * A hidden or kept profile is never asked whether it is still needed.
//! * Unknown variants and members are refused.

use std::sync::Arc;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

const PAGE: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const P: &str = "b2b2b2b2b2b2b2b2b2b2b2b2";
const Q: &str = "c3c3c3c3c3c3c3c3c3c3c3c3";
const R: &str = "d4d4d4d4d4d4d4d4d4d4d4d4";
const X: &str = "f6f6f6f6f6f6f6f6f6f6f6f6";

fn ask(q: &str, mut body: Value) -> Result<Value, CoreError> {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    body["q"] = json!(q);
    AppModel::new(cx).query(Card::Account, json!({ "identityPlaces": body }))
}

fn rec(id: &str, devices: &[&str], hidden: bool) -> Value {
    json!({ "id": id, "deviceIds": devices, "alId": null, "nickname": id, "avatar": null, "createdAt": "2025-01-01T00:00:00.000Z", "hidden": hidden, "updatedAt": "" })
}

/// Profiles P and Q with keys here, R without; R hidden when asked.
fn here(r_hidden: bool) -> String {
    json!({
        "active": null,
        "identities": [rec("profile-P", &[P], false), rec("profile-Q", &[Q], false), rec("profile-R", &[R], r_hidden)],
        "bindings": [{ "identityId": "profile-gone", "kind": "haus", "ref": "space-1" }, { "identityId": "profile-R", "kind": "haus", "ref": "space-R" }],
        "keys": [["profile-P", P], ["profile-Q", Q]],
    })
    .to_string()
}

#[test]
fn the_senders_ids_cannot_choose_my_profile() {
    let item = |ids: Value, arrived: Value| ask("item", json!({ "here": here(false), "ids": ids, "page": PAGE, "arrivedAs": arrived, "linked": [] })).unwrap();
    // The page named beside a profile: the page.
    assert_eq!(item(json!([X, P, PAGE]), Value::Null), json!("page"));
    // Two profiles named: nobody.
    assert_eq!(item(json!([X, P, Q]), Value::Null), Value::Null);
    // One profile named: that profile's key here.
    assert_eq!(item(json!([X, P]), Value::Null), json!(0));
    // A profile without its keys here: nobody, never the page.
    assert_eq!(item(json!([X, R]), Value::Null), Value::Null);
    // Arrived under a foreign id or no text: the page.
    assert_eq!(item(json!([X, P]), json!(X)), json!("page"));
    assert_eq!(item(json!([X, P]), json!(5)), json!("page"));
}

#[test]
fn a_group_of_a_profile_without_keys_gets_nobody() {
    let kreis = |tag: Value, members: Value| ask("kreis", json!({ "here": here(false), "group": "g", "page": PAGE, "tag": tag, "members": members })).unwrap();
    assert_eq!(kreis(json!("profile-R"), json!([PAGE])), Value::Null, "the tag outranks the page's membership");
    assert_eq!(kreis(Value::Null, json!([X, R])), Value::Null);
    assert_eq!(kreis(json!("profile-gone"), json!([PAGE])), Value::Null);
    assert_eq!(kreis(Value::Null, json!([X, Q])), json!(1));
    // A binding to an identity that is gone decides nothing.
    assert_eq!(ask("speaker", json!({ "here": here(false), "kind": "haus", "ref": "space-1" })).unwrap(), Value::Null);
}

#[test]
fn hidden_stays_hidden_and_short_ids_mark_nothing() {
    let row = |r: Value| ask("hiddenRow", json!({ "here": here(true), "groups": [["group-1", [R]]], "row": r.to_string() }));
    assert_eq!(row(json!({ "id": format!("{X}@profile-R") })).unwrap(), json!(true));
    assert_eq!(row(json!({ "spaceId": "space-R" })).unwrap(), json!(true));
    assert_eq!(row(json!({ "id": "group-1" })).unwrap(), json!(true));
    assert_eq!(row(json!({ "identityId": "profile-R", "id": 5 })).unwrap(), json!(true));
    assert!(matches!(row(json!({ "id": 5 })), Err(CoreError::Refused("identity-type-error"))));
    // No hidden identity: nothing is hidden, nothing throws.
    assert_eq!(ask("hiddenRow", json!({ "here": here(false), "groups": [], "row": json!({ "id": 5 }).to_string() })).unwrap(), json!(false));
    let short = json!([{ "id": "a", "deviceIds": ["b", "", "c"], "alId": "AL", "nickname": "x" }]).to_string();
    assert_eq!(ask("markers", json!({ "here": here(false), "groups": [], "records": short })).unwrap(), Value::Null);
}

#[test]
fn the_contact_store_keeps_its_rules() {
    let contact = |device: &str, extra: Value| {
        let mut c = json!({ "identityId": "profile-P", "deviceId": device, "displayName": "N", "publicKeyJwk": { "kty": "EC" }, "addedAt": "first" });
        for (k, v) in extra.as_object().unwrap() {
            c[k] = v.clone();
        }
        c
    };
    let save = |list: Value, c: Value, own: Value| {
        let order: Vec<String> = c.as_object().unwrap().keys().cloned().collect();
        ask("contactSave", json!({ "list": list.to_string(), "contact": c.to_string(), "order": order, "own": own, "now": "now" })).unwrap()
    };
    assert_eq!(save(json!([]), contact(PAGE, json!({})), json!([PAGE])), Value::Null, "an own device is never a contact");
    let stored = json!([contact(X, json!({})), null, 5, { "identityId": "profile-P" }]);
    let plan = save(stored, contact(X, json!({ "addedAt": "later", "displayName": "M" })), json!([]));
    let next = Jv::parse(plan["next"].as_str().unwrap()).unwrap().to_value();
    assert_eq!(next.as_array().unwrap().len(), 1, "broken entries do not survive");
    assert_eq!(next[0]["addedAt"], json!("first"));
    assert_eq!(next[0]["displayName"], json!("M"));
    assert_eq!(save(json!([]), contact(X, json!({ "publicKeyJwk": "k" })), json!([])), Value::Null);
}

#[test]
fn a_hidden_or_kept_profile_is_never_asked() {
    let old = json!([["2020-01-01T00:00:00.000Z", 1_577_836_800_000_i64, 1_593_561_600_000_i64], [null, "NaN", "NaN"], [null, "NaN", "NaN"]]);
    let mut kept = rec("profile-K", &["k1k1k1k1k1"], false);
    kept["keptAt"] = json!("2021-01-01");
    let h = json!({ "active": null, "identities": [rec("profile-H", &["h1h1h1h1h1"], true), kept], "bindings": [], "keys": [] }).to_string();
    assert_eq!(ask("due", json!({ "here": h, "now": 1_800_000_000_000_i64, "stamps": [old, old] })).unwrap(), Value::Null);
}

#[test]
fn odd_questions_are_refused() {
    assert!(ask("nope", json!({})).is_err());
    assert!(ask("hidden", json!({ "here": here(false), "extra": 1 })).is_err());
    assert!(ask("hidden", json!({ "here": "kaputt{" })).is_err());
    assert!(ask("item", json!({ "here": here(false), "ids": [5], "page": PAGE, "linked": [] })).is_err());
    assert!(ask("speaker", json!({ "here": 5, "kind": "haus", "ref": "x" })).is_err());
}
