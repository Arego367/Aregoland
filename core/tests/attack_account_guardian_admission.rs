//! Attacks on the account card's guardian admission part (3900g): the door a
//! guardian's setting passes must refuse forged, replayed and foreign input —
//! a genuine signature carried to another value, level, category or child, a
//! forged one trying to poison the replay ledger, an older package replayed,
//! a sender who is no guardian or not confirmed, a head that does not name
//! this device, a key that is none, malformed calls.

use std::sync::Arc;

use aregoland_core::doors::keys;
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
    v: Value,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    Rig { m: AppModel::new(cx), store, v: vectors() }
}

impl Rig {
    /// A genuine package of the vectors by its label, as the adapter sends it.
    fn genuine(&self, label: &str) -> Value {
        let s = self.v["steps"].as_array().unwrap().iter().find(|s| s["label"] == json!(label)).unwrap_or_else(|| panic!("{label}"));
        let i = &s["input"];
        let mut p = json!({
            "childDeviceId": i["childDeviceId"], "kategorie": i["kategorie"], "guardianId": i["guardianId"],
            "signature": i["signature"], "timestamp": i["timestamp"], "payloadEncrypted": i["payloadEncrypted"],
            "myGuardian": true, "confirmed": true,
        });
        for k in ["fskLevel", "format", "headSignature", "headDevices"] {
            if let Some(x) = i.get(k).filter(|x| **x != json!("__undefined__")) {
                p[k] = x.clone();
            }
        }
        p
    }
    fn admit(&mut self, mut p: Value) -> String {
        let mut pre = p.clone();
        pre.as_object_mut().unwrap().remove("key");
        pre["q"] = json!("precheck");
        let early = self.m.query(Card::Account, json!({ "guardianAdmission": pre })).unwrap();
        if !early.is_null() {
            return early["reason"].as_str().unwrap().to_string();
        }
        p["op"] = json!("admit");
        if p.get("key").is_none() {
            p["key"] = self.v["guardian"]["key"].clone();
        }
        let out = self.m.act(Card::Account, json!({ "guardianAdmission": p })).unwrap();
        out["reason"].as_str().unwrap().to_string()
    }
    fn ledger(&self) -> Option<String> {
        self.store.get(&keys::AREGOLAND_GUARDIAN_GRANT_LEDGER).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
}

#[test]
fn a_genuine_signature_carries_nothing_else() {
    let mut r = rig();
    let g = r.genuine("level 6 signed and sent");
    for (k, x) in [("payloadEncrypted", json!("UFd2MQ==")), ("fskLevel", json!(12)), ("fskLevel", json!("6 ")), ("kategorie", json!("world")), ("timestamp", json!("2026-10-30T10:00:00.001Z")), ("childDeviceId", r.v["stranger"]["id"].clone())] {
        let mut p = g.clone();
        p[k] = x;
        assert_eq!(r.admit(p), "bad-signature", "{k}");
    }
    let mut p = g.clone();
    p.as_object_mut().unwrap().remove("fskLevel");
    assert_eq!(r.admit(p), "bad-signature", "the level left out");
    assert_eq!(r.ledger(), None, "nothing forged moved the ledger");
    assert_eq!(r.admit(g), "ok");
}

#[test]
fn a_forged_package_cannot_poison_the_ledger() {
    let mut r = rig();
    let mut forged = r.genuine("genuine");
    forged["timestamp"] = json!("2099-01-01T00:00:00.000Z");
    assert_eq!(r.admit(forged), "bad-signature");
    assert_eq!(r.ledger(), None);
    assert_eq!(r.admit(r.genuine("genuine")), "ok");
}

#[test]
fn an_older_package_is_a_replay_and_the_same_one_moves_nothing() {
    let mut r = rig();
    assert_eq!(r.admit(r.genuine("setting at t1")), "ok");
    let after = r.ledger();
    assert_eq!(r.admit(r.genuine("the same again (receipt repeat)")), "ok");
    assert_eq!(r.ledger(), after);
    assert_eq!(r.admit(r.genuine("older than t1")), "replay");
    assert_eq!(r.admit(r.genuine("an unreadable time")), "replay");
    assert_eq!(r.ledger(), after);
}

#[test]
fn no_guardian_and_no_confirmation_end_before_any_key() {
    let mut r = rig();
    let mut p = r.genuine("genuine");
    p["myGuardian"] = json!(false);
    assert_eq!(r.admit(p.clone()), "not-a-guardian");
    p["myGuardian"] = json!(true);
    p["confirmed"] = json!(false);
    assert_eq!(r.admit(p), "guardian-not-confirmed");
    // Even the door itself, asked directly, refuses before looking at the key.
    let mut direct = r.genuine("genuine");
    direct["confirmed"] = json!(false);
    direct["op"] = json!("admit");
    direct["key"] = r.v["guardian"]["key"].clone();
    let out = r.m.act(Card::Account, json!({ "guardianAdmission": direct })).unwrap();
    assert_eq!(out["reason"], json!("guardian-not-confirmed"));
    assert_eq!(r.ledger(), None);
}

#[test]
fn a_head_must_name_this_device_and_be_his() {
    let mut r = rig();
    let child = r.v["child"].clone();
    let mut p = r.genuine("newer format, genuine head");
    // Carried to another child: the list does not name it.
    p["childDeviceId"] = json!("ffffffffffffffffffffffff");
    assert_eq!(r.admit(p.clone()), "bad-signature");
    // The list changed to name me alone: the head no longer verifies.
    p["childDeviceId"] = child.clone();
    p["headDevices"] = json!([child]);
    assert_eq!(r.admit(p.clone()), "bad-signature");
    // A forged head under the genuine list.
    let mut q = r.genuine("newer format, genuine head");
    q["headSignature"] = r.genuine("genuine")["signature"].clone();
    assert_eq!(r.admit(q), "bad-signature");
    // The format claimed lower than the head says: the value signature is checked, and fails.
    let mut lower = r.genuine("newer format, genuine head");
    lower["format"] = json!(1);
    lower["payloadEncrypted"] = json!("swapped");
    assert_eq!(r.admit(lower), "bad-signature");
    assert_eq!(r.ledger(), None);
    assert_eq!(r.admit(r.genuine("newer format, genuine head")), "newer-format");
}

#[test]
fn a_key_that_is_none_verifies_nothing() {
    let mut r = rig();
    for key in [json!({}), json!({ "kty": "EC", "crv": "P-256", "x": "AAAA", "y": "AAAA" }), json!("key"), json!([1]), r.v["stranger"]["key"].clone()] {
        let mut p = r.genuine("genuine");
        p["key"] = key.clone();
        assert_eq!(r.admit(p), "bad-signature", "{key}");
    }
    let mut p = r.genuine("genuine");
    p["key"] = Value::Null;
    assert_eq!(r.admit(p), "no-key");
    let mut wa = r.genuine("genuine");
    wa["signature"] = json!("WA1:eyJzIjoiIiwiYSI6IiIsImMiOiIifQ");
    assert_eq!(r.admit(wa), "bad-signature");
    assert_eq!(r.ledger(), None);
}

#[test]
fn malformed_calls_are_refused_at_the_border() {
    let r = rig();
    let mut p = r.genuine("genuine");
    p["q"] = json!("precheck");
    p["myGuardian"] = json!("yes");
    assert!(r.m.query(Card::Account, json!({ "guardianAdmission": p })).is_err());
    let mut p = r.genuine("genuine");
    p["q"] = json!("precheck");
    p["signature"] = json!(5);
    assert!(r.m.query(Card::Account, json!({ "guardianAdmission": p })).is_err());
    let mut p = r.genuine("genuine");
    p["q"] = json!("precheck");
    p["extra"] = json!(1);
    assert!(r.m.query(Card::Account, json!({ "guardianAdmission": p })).is_err());
    assert!(r.m.query(Card::Account, json!({ "guardianAdmission": { "q": "headData", "devices": ["a", 5], "format": 2, "kategorie": "x", "timestamp": "t" } })).is_err());
}
