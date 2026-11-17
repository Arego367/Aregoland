//! The CEO's decision 4456bb (a), built in 4456bc: the child's sealed reports
//! go only to PROVEN guardian devices, like its state — a device slipped into
//! the unproven list of a guardian's devices, with a real key of its own, gets
//! no envelope; the pulls still go to every listed device (3329l). Cost, named
//! on card 2 2.5: a report sealed before a second device's list is proven
//! never reaches that device.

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

#[test]
fn a_device_slipped_into_the_unproven_list_gets_no_report() {
    let m = rig();
    let ((g, gk), (d, dk), (e, ek)) = (who(), who(), who());
    // A real, self-certifying key — only nobody proved that it belongs to this guardian.
    let world = json!([{ "id": g, "key": gk, "devices": [{ "deviceId": d, "key": dk }, { "deviceId": e, "key": ek }], "attested": [{ "deviceId": d, "key": dk }] }]);
    let ask = |purpose: &str| m.query(Card::Account, json!({ "guardianRelay": { "q": "devices", "guardians": world.to_string(), "purpose": purpose } })).unwrap();
    let reports: Value = serde_json::from_str(ask("reports").as_str().unwrap()).unwrap();
    assert_eq!(reports, json!([{ "deviceId": g, "jwk": gk }, { "deviceId": d, "jwk": dk }]), "the injected device gets no envelope (4456bc)");
    assert_eq!(ask("pulls"), json!([g, d, e]), "a pull still goes to every listed device (3329l)");
    assert_eq!(ask("scope"), json!([g, d]));
    assert!(m.query(Card::Account, json!({ "guardianRelay": { "q": "devices", "guardians": "[]", "purpose": "everyone" } })).is_err(), "no purpose of its own");
}
