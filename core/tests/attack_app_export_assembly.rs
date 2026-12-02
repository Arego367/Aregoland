//! Attacks on assembling the full export (4457ah): what the export must hold
//! whatever the server, the moment archive or the profiles say.
//!
//! * No private key reaches the export through the server part or the
//!   moment archive.
//! * An unreadable moment archive is said in its category, never left out.
//! * A hidden profile and the active one never get a part of their own; a
//!   profile's part never carries another profile's places.
//! * A profile whose keys are not on this device always carries its gap.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn ask(m: &AppModel, q: &str, input: Value) -> Value {
    m.query(Card::App, json!({ "dataExport": { "q": q, "input": input.to_string() } })).unwrap()
}

fn text(m: &AppModel, q: &str, input: Value) -> Value {
    serde_json::from_str(ask(m, q, input).as_str().unwrap()).unwrap()
}

fn base() -> Value {
    json!({ "exportDate": "d", "appVersion": "v", "categories": [] })
}

#[test]
fn no_private_key_through_the_server_or_the_archive() {
    let m = rig();
    let jwk = json!({ "kty": "EC", "crv": "P-256", "x": "x", "y": "y", "d": "SECRET" });
    let out = text(&m, "full", json!({ "base": base(), "archive": { "list": [{ "id": "m", "key": jwk }, jwk] }, "server": { "data": { "k": jwk, "l": [jwk] }, "gap": null } }));
    assert!(!out.to_string().contains("SECRET"), "{out}");
    assert_eq!(out["categories"].as_array().unwrap().len(), 2);
}

#[test]
fn an_unreadable_archive_is_said() {
    let m = rig();
    let out = text(&m, "full", json!({ "base": base(), "archive": { "unreadable": true }, "server": null }));
    assert_eq!(out["categories"][0]["category"], json!("kreis_archiv"));
    assert!(out["categories"][0]["data"]["nicht_lesbar"].as_str().unwrap().contains("nicht lesbar"));
}

#[test]
fn no_part_for_the_hidden_or_active_profile_and_no_foreign_places() {
    let m = rig();
    let chosen = ask(&m, "identityChosen", json!({ "records": [{ "id": "a" }, { "id": "b", "hidden": true }, { "id": "c" }, { "id": "d", "hidden": "yes" }], "active": "c" }));
    assert_eq!(chosen, json!([0]));
    let part = text(&m, "identityPart", json!({ "record": { "id": "a" }, "bindings": [{ "identityId": "a", "kind": "haus", "ref": "S1" }, { "identityId": "z", "kind": "haus", "ref": "S9" }, { "kind": "haus", "ref": "S8" }], "exportDate": "d", "appVersion": "v", "server": null }));
    assert_eq!(part["categories"][0]["data"]["orte"], json!([{ "kind": "haus", "ref": "S1" }]));
}

#[test]
fn a_profile_without_its_keys_carries_its_gap() {
    let m = rig();
    let part = text(&m, "identityPart", json!({ "record": { "id": "a" }, "bindings": [], "exportDate": "d", "appVersion": "v", "server": null }));
    assert_eq!(part["gaps"], json!([{ "category": "server_konto", "reason": "not_on_this_device" }]));
}
