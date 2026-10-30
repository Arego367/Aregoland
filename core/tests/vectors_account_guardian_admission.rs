//! The account card's guardian admission part, against the web app's vectors
//! (account-guardian-admission.json, 3900g; writer
//! `scripts/native-shared/vectors/account-guardian-admission.ts`, written
//! before the web ran them on the core): every package through card 2's JSON
//! face exactly as `guardian-setting-admission.ts` calls it — the checks
//! before the key, then the door with the key the resolver gave — with the
//! same verdict and the same replay ledger; the signed strings and the switch
//! values; the switch request's signature checked with the guardian's key.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::formats::account::{public_from_jwk, verify_any_identity_signature};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/account-guardian-admission.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    Rig { m: AppModel::new(cx), store }
}

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Account, json!({ "guardianAdmission": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Account, json!({ "guardianAdmission": a })).unwrap_or_else(|e| panic!("{a}: {e}"))
    }
    fn ledger(&self) -> Value {
        self.store.get(&keys::AREGOLAND_GUARDIAN_GRANT_LEDGER).unwrap().map_or(Value::Null, |b| json!(String::from_utf8(b).unwrap()))
    }
}

/// The package as the adapter hands it over (`__undefined__` = absent).
fn package(step: &Value) -> Value {
    let i = &step["input"];
    let mut p = json!({
        "childDeviceId": i["childDeviceId"], "kategorie": i["kategorie"], "guardianId": i["guardianId"],
        "signature": i["signature"], "timestamp": i["timestamp"], "payloadEncrypted": i["payloadEncrypted"],
        "myGuardian": step["facts"]["myGuardian"], "confirmed": step["facts"]["confirmed"],
    });
    for k in ["fskLevel", "format", "headSignature", "headDevices"] {
        if let Some(v) = i.get(k) {
            if v != &json!("__undefined__") {
                p[k] = v.clone();
            }
        }
    }
    p
}

#[test]
fn every_package_and_string_step_by_step() {
    let v = vectors();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 60);
    let mut r = rig();
    let mut admitted = 0;
    for (i, step) in steps.iter().enumerate() {
        let at = format!("admission step {i} {} {}", step["op"], step["label"]);
        let ret = match step["op"].as_str().unwrap() {
            "resolver" => continue,
            "admit" => {
                let p = package(step);
                let mut pre = p.clone();
                pre["q"] = json!("precheck");
                let early = r.ask(pre);
                if early.is_null() {
                    let key = match step["key"].as_str().unwrap() {
                        "guardian" => v["guardian"]["key"].clone(),
                        "stranger" => v["stranger"]["key"].clone(),
                        _ => Value::Null,
                    };
                    let mut a = p;
                    a["op"] = json!("admit");
                    a["key"] = key;
                    r.act(a)
                } else {
                    early
                }
            }
            "signedData" => {
                let a = &step["args"];
                r.ask(json!({ "q": "signedData", "childId": a[0], "kategorie": a[1], "timestamp": a[2], "fskLevel": a[3], "payloadEncrypted": a[4] }))
            }
            "headData" => {
                let a = &step["args"];
                r.ask(json!({ "q": "headData", "devices": a[0], "format": a[1], "kategorie": a[2], "timestamp": a[3] }))
            }
            "fskField" => {
                if step["value"] == json!("__undefined__") {
                    r.ask(json!({ "q": "fskField" }))
                } else {
                    r.ask(json!({ "q": "fskField", "value": step["value"] }))
                }
            }
            "switchValues" => r.ask(json!({ "q": "switchValues", "values": step["values"] })),
            "postSwitches" => {
                // The request is the web's; its signature covers the core's values.
                let body = &step["ret"]["body"];
                let values = r.ask(json!({ "q": "switchValues", "values": step["values"] }));
                let data = format!("{}child_settings{}{}", body["child_id"].as_str().unwrap(), values.as_str().unwrap(), body["timestamp"].as_str().unwrap());
                let key = public_from_jwk(&v["guardian"]["key"]).unwrap();
                assert!(verify_any_identity_signature(&key, body["signature"].as_str().unwrap(), &data), "{at}");
                step["ret"].clone()
            }
            other => panic!("{at}: no op {other}"),
        };
        assert_eq!(ret, step["ret"], "{at}");
        if step["op"] == json!("admit") {
            assert_eq!(r.ledger(), step["ledger"], "{at}: ledger");
            admitted += 1;
        }
    }
    assert!(admitted > 40);
}
