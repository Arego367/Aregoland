//! Card 2's guardian relay queue, the rules the web kept (cover 4456, piece
//! 4456ao), against the web app's vectors (guardian-relay-rules.json; writer
//! `scripts/native-shared/vectors/guardian-relay-rules.ts`, written before
//! `guardian-relay-outbox.ts` asked the core): what travels to the own
//! devices, the pot's id and stamp, whether an entry's object is gone (from
//! the facts the web read), whether a set of envelopes goes out, the wake
//! tier and a wake's answer, the receipt with and without its account size,
//! the live profile edit from FSK 12 — through the part `guardianRelay`. The
//! signatures the web drew are checked against the core's strings.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::formats::account::{public_from_jwk, verify_any_identity_signature};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn text(v: &Value) -> Value {
    v.as_str().map_or(v.clone(), |t| serde_json::from_str(t).unwrap())
}

fn holds(jwk: &Value, signature: &Value, data: &str) -> bool {
    let key = public_from_jwk(&json!({ "kty": jwk["kty"], "crv": jwk["crv"], "x": jwk["x"], "y": jwk["y"] })).expect("a public key");
    verify_any_identity_signature(&key, signature.as_str().expect("a signature"), data)
}

#[test]
fn the_relay_rules_left_on_the_web_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/guardian-relay-rules.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 120, "too few steps");
    let key = &v["guardian"]["publicKeyJwk"];
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    let m = AppModel::new(cx);
    let mut seen = [0usize; 7];
    for (i, step) in steps.iter().enumerate() {
        let op = step["op"].as_str().unwrap();
        let at = format!("relay rules step {i} {op} {}", step["label"]);
        let q = |b: Value| m.query(Card::Account, json!({ "guardianRelay": b })).unwrap_or_else(|e| panic!("{at}: {e}"));
        let ret = &step["ret"];
        if op != "potStamp" {
            assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        }
        match op {
            "raw" => {
                if step["key"] != "aregoland_pending_guardian_relays" {
                    continue; // the identity and the level: the web's facts here
                }
                match step["value"].as_str() {
                    Some(v) => store.put(&keys::AREGOLAND_PENDING_GUARDIAN_RELAYS, v.as_bytes()).unwrap(),
                    None => store.remove(&keys::AREGOLAND_PENDING_GUARDIAN_RELAYS).unwrap(),
                }
            }
            "wish" | "hold" | "bitte" => {} // other stores; their facts come with the gone steps
            "travelling" => {
                seen[0] += 1;
                assert_eq!(&text(&q(json!({ "q": "travelling" }))), ret, "{at}");
            }
            "potId" => assert_eq!(&q(json!({ "q": "potId", "item": text(&step["item"]) })), ret, "{at}"),
            "potStamp" => {
                seen[1] += 1;
                let out = q(json!({ "q": "potStamp", "item": text(&step["item"]) }));
                match step["error"].as_str() {
                    Some(e) => assert!(out.is_null() && e == "threw RangeError", "{at}: no ISO form, the web throws"),
                    None => assert_eq!(&out, ret, "{at}"),
                }
            }
            "gone" => {
                seen[2] += 1;
                let payload = text(&step["payload"]);
                let facts = &ret["facts"];
                let first = q(json!({ "q": "gone", "payload": payload, "facts": {} }));
                if let Some(names) = first["ask"].as_array() {
                    for n in names {
                        assert!(facts.get(n.as_str().unwrap()).is_some(), "{at}: the core asks {n}, the web read it");
                    }
                }
                assert_eq!(q(json!({ "q": "gone", "payload": payload, "facts": facts })), json!({ "gone": ret["gone"] }), "{at}");
            }
            "set" => {
                seen[3] += 1;
                assert_eq!(&q(json!({ "q": "set", "sealed": step["sealed"], "live": step["live"], "entrySealed": step["entrySealed"], "failed": step["failed"] })), ret, "{at}");
            }
            "tier" => assert_eq!(&q(json!({ "q": "wakes", "tier": step["tier"] })), ret, "{at}"),
            "wake" => {
                seen[4] += 1;
                assert_eq!(&q(json!({ "q": "wakeOutcome", "result": step["result"], "catchUp": step["catchUp"] })), ret, "{at}");
            }
            "ack" => {
                seen[5] += 1;
                let ids = json!({ "device": step["device"], "child": step["child"], "relayId": step["relayId"], "size": step["size"] });
                let mut b = ids.clone();
                b["q"] = json!("ackPlan");
                let plan = q(b);
                if ret.is_null() {
                    assert!(plan.is_null() || step["label"] == "no private key", "{at}: no receipt");
                    continue;
                }
                let mut f = ids.clone();
                f["q"] = json!("ackFrame");
                f["signature"] = ret["signature"].clone();
                if let Some(s) = ret.get("devices_signature") {
                    f["sizeSignature"] = s.clone();
                }
                assert_eq!(&text(&q(f)), ret, "{at}: the receipt");
                assert!(holds(key, &ret["signature"], plan["data"].as_str().unwrap()), "{at}: signed the core's string");
                match plan["sizeData"].as_str() {
                    Some(d) => assert!(holds(key, &ret["devices_signature"], d), "{at}: the section signed"),
                    None => assert!(ret.get("devices").is_none(), "{at}: no section without a number"),
                }
            }
            "profileEdit" => {
                seen[6] += 1;
                assert_eq!(ret, &json!(false), "{at}");
                assert_eq!(q(json!({ "q": "profileEdit", "child": "KID-1", "nickname": "Mia", "fsk": step["level"] })), Value::Null, "{at}: nothing from FSK 12");
            }
            other => panic!("{at}: unknown op {other}"),
        }
    }
    assert!(seen.iter().all(|n| *n > 0), "every kind of step ran: {seen:?}");
}
