//! Attacks on the one answer to „which devices are this child's guardian
//! devices" (cover 4456, piece 4456ap): a key that is not the device's own
//! never gets an envelope, whoever carries it; an unproven list never counts
//! where proof is asked; an id counts once, empty ids never; the JSON face
//! refuses bent questions.

use std::sync::Arc;

use aregoland_core::crypto::P256Secret;
use aregoland_core::formats::account::{device_id, public_jwk};
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn who() -> (String, Value) {
    let public = P256Secret::generate().unwrap().public();
    (device_id(&public), public_jwk(&public))
}

fn devices(m: &AppModel, guardians: Value, attested: bool, keys: bool) -> Value {
    let out = m.query(Card::Account, json!({ "guardianRelay": { "q": "devices", "guardians": guardians.to_string(), "attested": attested, "keys": keys } })).unwrap();
    if keys { serde_json::from_str(out.as_str().unwrap()).unwrap() } else { out }
}

#[test]
fn a_key_that_is_not_the_devices_own_never_gets_an_envelope() {
    let m = rig();
    let ((g, gk), (d, dk), (_, sk)) = (who(), who(), who());
    let world = json!([{ "id": g, "key": sk, "devices": [{ "deviceId": d, "key": sk }, { "deviceId": g, "key": gk }], "attested": [] }]);
    let out = devices(&m, world, false, true);
    assert_eq!(out, json!([{ "deviceId": g, "jwk": gk }]), "the stranger's key is nobody's here — the guardian only with his own");
    let swapped = json!([{ "id": g, "key": dk, "devices": [], "attested": [] }]);
    assert_eq!(devices(&m, swapped, false, true), json!([]), "a real key of ANOTHER device under this id: none");
    let text = json!([{ "id": g, "key": "key", "devices": [{ "deviceId": d, "key": [dk] }], "attested": [] }]);
    assert_eq!(devices(&m, text, false, true), json!([]), "no key that is no key");
}

#[test]
fn for_the_reports_a_foreign_key_holds_the_device_back_by_name() {
    let m = rig();
    let ((g, gk), (_, sk)) = (who(), who());
    let ask = |w: Value| -> Value { serde_json::from_str(m.query(Card::Account, json!({ "guardianRelay": { "q": "devices", "guardians": w.to_string(), "attested": false, "keys": true, "holdBack": true } })).unwrap().as_str().unwrap()).unwrap() };
    assert_eq!(ask(json!([{ "id": g, "key": sk, "devices": [], "attested": [] }])), json!([{ "deviceId": g, "jwk": null }]), "named, never sealed for the stranger's key");
    assert_eq!(ask(json!([{ "id": g, "key": sk, "devices": [{ "deviceId": g, "key": gk }], "attested": [] }])), json!([{ "deviceId": g, "jwk": gk }]), "his own key, once it comes, takes the place");
    assert_eq!(ask(json!([{ "id": g, "key": gk, "devices": [{ "deviceId": g, "key": sk }], "attested": [] }])), json!([{ "deviceId": g, "jwk": gk }]), "a foreign key never replaces his own");
    assert_eq!(ask(json!([{ "id": g, "key": null, "devices": [], "attested": [] }])), json!([]), "no key at all: no recipient, as before");
}

#[test]
fn an_unproven_list_never_counts_where_proof_is_asked() {
    let m = rig();
    let ((g, gk), (d, dk)) = (who(), who());
    let world = json!([{ "id": g, "key": gk, "devices": [{ "deviceId": d, "key": dk }, { "deviceId": "EVIL" }], "attested": [] }]);
    assert_eq!(devices(&m, world.clone(), true, false), json!([g]), "attested: the anchored guardian alone");
    assert_eq!(devices(&m, world.clone(), true, true), json!([{ "deviceId": g, "jwk": gk }]));
    assert_eq!(devices(&m, world, false, false), json!([g, d, "EVIL"]), "listed: every listed id, key or not");
}

#[test]
fn an_id_counts_once_and_empty_ids_never() {
    let m = rig();
    let ((g, gk), (d, dk)) = (who(), who());
    let world = json!([
        { "id": "", "key": gk, "devices": [{ "deviceId": d, "key": dk }], "attested": [] },
        { "id": g, "key": gk, "devices": [{ "deviceId": d, "key": dk }, { "deviceId": "", "key": dk }, { "deviceId": g, "key": gk }], "attested": [] },
        { "id": "G2", "key": null, "devices": [{ "deviceId": d, "key": dk }], "attested": [] },
    ]);
    assert_eq!(devices(&m, world.clone(), false, false), json!([g, d, "G2"]), "a guardian without an id brings nobody");
    assert_eq!(devices(&m, world, false, true), json!([{ "deviceId": g, "jwk": gk }, { "deviceId": d, "jwk": dk }]));
}

#[test]
fn the_json_face_refuses_bent_questions() {
    let m = rig();
    for bent in [
        json!({ "q": "devices", "guardians": [], "attested": true, "keys": true }),
        json!({ "q": "devices", "guardians": "{", "attested": true, "keys": true }),
        json!({ "q": "devices", "guardians": "{}", "attested": true, "keys": true }),
        json!({ "q": "devices", "guardians": "[]", "attested": "yes", "keys": true }),
        json!({ "q": "devices", "guardians": "[]", "attested": true }),
    ] {
        assert!(m.query(Card::Account, json!({ "guardianRelay": bent.clone() })).is_err(), "{bent}");
    }
}
