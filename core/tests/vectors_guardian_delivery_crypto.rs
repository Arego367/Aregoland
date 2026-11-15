//! Card 2's guardian delivery queue, the rules beside the crypto and the
//! network (cover 4456, piece 4456av), against the web app's vectors
//! (guardian-delivery-crypto.json; writer
//! `scripts/native-shared/vectors/guardian-delivery-crypto.ts`, written before
//! `guardian-delivery-outbox.ts` asked the core): whether a held package is
//! stale, the unsigned approval signed now, the way a package leaves and the
//! profile's frame, the profile's package, the child's receipt and its sister
//! device, which packages a new seal key replaces and which refused ones
//! „Erneut senden" starts — through the part `guardianOutbox`, this device's
//! identity handed in as the web read it. The signatures the web drew are
//! checked, not reproduced.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::formats::account::{public_from_jwk, verify_any_identity_signature};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn text(v: &Value) -> Value {
    v.as_str().map_or(v.clone(), |t| serde_json::from_str(t).unwrap())
}

fn holds(jwk: &Value, signature: &Value, data: &str) -> bool {
    let key = public_from_jwk(&json!({ "kty": jwk["kty"], "crv": jwk["crv"], "x": jwk["x"], "y": jwk["y"] })).expect("a public key");
    verify_any_identity_signature(&key, signature.as_str().expect("a signature"), data)
}

/// The list as stored, `[]` for none.
fn list(v: &Value) -> Vec<Value> {
    match text(v) {
        Value::Array(a) => a,
        _ => Vec::new(),
    }
}

/// This device's identity as the web handed it in.
fn ident(b: &mut Map<String, Value>, me: &str, key: &Value) {
    b.insert("me".into(), json!(me));
    if let Some(k) = key.as_str() {
        b.insert("myKey".into(), json!(k));
    }
}

fn same(a: &Value, b: &Value) -> bool {
    a["childId"] == b["childId"] && a["key"] == b["key"] && a["createdAt"] == b["createdAt"]
}

#[test]
fn the_delivery_rules_beside_crypto_and_network_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/guardian-delivery-crypto.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 130, "too few steps");
    let guardians = [v["guardian"].clone(), v["sister"].clone()];
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    let m = AppModel::new(cx);
    let (mut me, mut my_key) = (String::new(), Value::Null);
    let mut guardian_key = Value::Null;
    let mut open = false;
    let mut seen = [0usize; 8];
    for (i, step) in steps.iter().enumerate() {
        let op = step["op"].as_str().unwrap();
        let at = format!("delivery crypto step {i} {op} {}", step["label"]);
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        let q = |b: Value| m.query(Card::Account, json!({ "guardianOutbox": b })).unwrap_or_else(|e| panic!("{at}: {e}"));
        let ret = &step["ret"];
        match op {
            "raw" => {
                // The children and the re-delivery marks are other parts' (the web's side here).
                if step["key"] != "aregoland_pending_guardian_deliveries" {
                    continue;
                }
                match step["value"].as_str() {
                    Some(v) => store.put(&keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES, v.as_bytes()).unwrap(),
                    None => store.remove(&keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES).unwrap(),
                }
            }
            "me" => {
                me = step["id"].as_str().unwrap_or("").to_string();
                my_key = step["key"].clone();
                if step["label"] == "the guardian" {
                    guardian_key = text(&step["key"]);
                }
            }
            "line" => open = step["open"].as_bool().unwrap(),
            "clock" => {}
            "stale" => {
                seen[0] += 1;
                let mut b = Map::new();
                b.insert("q".into(), json!("stale"));
                b.insert("child".into(), step["child"].clone());
                b.insert("message".into(), step["message"].clone());
                ident(&mut b, &me, &my_key);
                assert_eq!(&q(Value::Object(b)), ret, "{at}");
            }
            "resign" => {
                seen[1] += 1;
                let mut b = Map::new();
                b.insert("q".into(), json!("resign"));
                b.insert("child".into(), step["child"].clone());
                b.insert("message".into(), step["message"].clone());
                b.insert("timestamp".into(), step["timestamp"].clone());
                ident(&mut b, &me, &my_key);
                let plan = q(Value::Object(b));
                if plan.is_null() {
                    assert_eq!(ret, &text(&step["message"]), "{at}: it goes as it is");
                } else {
                    let mut want = text(&plan["message"]);
                    want["signature"] = ret["signature"].clone();
                    assert_eq!(ret, &want, "{at}: the signed message");
                    assert!(holds(&guardian_key, &ret["signature"], plan["data"].as_str().unwrap()), "{at}: the web signed what the core named");
                }
            }
            "way" => {
                seen[2] += 1;
                let child = step["child"].as_str().unwrap();
                let w = q(json!({ "q": "way", "child": child, "message": step["message"] }));
                if w["way"] == "own" {
                    let own: Vec<Value> = if open { w["frame"].as_str().map(|f| vec![serde_json::from_str(f).unwrap()]).unwrap_or_default() } else { Vec::new() };
                    assert_eq!(ret["own"], json!(own), "{at}: the own line");
                    assert_eq!(ret["relayed"], json!([]), "{at}: never the relay");
                } else {
                    assert_eq!(w, json!({ "way": "relay" }), "{at}");
                    assert_eq!(ret["own"], json!([]), "{at}: never the own line");
                    let relayed: Vec<Value> = if child.is_empty() { Vec::new() } else { vec![text(&step["message"])] };
                    assert_eq!(ret["relayed"], json!(relayed), "{at}: the relay");
                }
            }
            "viaServer" => {
                seen[3] += 1;
                let f = q(json!({ "q": "profileFrame", "child": step["child"], "message": step["message"] }));
                let sent = open && !f.is_null();
                assert_eq!(ret["sent"], json!(sent), "{at}");
                assert_eq!(ret["own"], if sent { json!([text(&f)]) } else { json!([]) }, "{at}");
            }
            "profileDelivery" => {
                seen[4] += 1;
                let a = text(&step["args"]);
                let p = q(json!({ "q": "profileDelivery", "child": a["childId"], "from": a["from"], "cipher": a["encryptedProfile"], "updatedAt": a["updatedAt"], "report": a["report"] == true }));
                if a["childId"] == "" {
                    assert_eq!(ret["held"], false, "{at}");
                    assert_eq!(ret["outbox"], Value::Null, "{at}");
                    continue;
                }
                let held = list(&ret["outbox"]);
                assert_eq!(held.len(), 1, "{at}");
                assert_eq!(held[0]["key"], p["key"], "{at}: the key");
                assert_eq!(held[0]["message"], text(&p["message"]), "{at}: the package");
                let mut stamped = text(&p["message"]);
                stamped["delivery_at"] = json!(held[0]["createdAt"].to_string());
                let f = q(json!({ "q": "profileFrame", "child": a["childId"], "message": stamped.to_string() }));
                assert_eq!(ret["own"], if f.is_null() { json!([]) } else { json!([text(&f)]) }, "{at}: what went over the own line");
            }
            "ack" => {
                seen[5] += 1;
                let id = text(&step["identity"]);
                let relayed = ret["relayed"].as_array().unwrap();
                if relayed.is_empty() {
                    let label = step["label"].as_str().unwrap();
                    assert!(step["guardian"] == "" || step["key"] == "" || id["deviceId"] == "" || label.contains("private"), "{at}: nothing went out");
                    continue;
                }
                let sent = &relayed[0];
                let mut b = Map::new();
                for (k, v) in [("q", json!("ackFrame")), ("child", id["deviceId"].clone()), ("key", step["key"].clone()), ("signature", sent["signature"].clone()), ("timestamp", step["timestamp"].clone()), ("guardian", step["guardian"].clone())] {
                    b.insert(k.into(), v);
                }
                let mut d = Map::new();
                d.insert("q".into(), json!("deliveryAt"));
                if let Some(at) = step.get("deliveryAt") {
                    d.insert("value".into(), at.clone());
                }
                let delivery_at = q(Value::Object(d));
                b.insert("deliveryAt".into(), delivery_at.clone());
                if !id["publicKeyJwk"].is_null() {
                    b.insert("jwk".into(), json!(id["publicKeyJwk"].to_string()));
                }
                if let Some(via) = step.get("via") {
                    b.insert("via".into(), via.clone());
                }
                let out = q(Value::Object(b));
                assert_eq!(sent, &text(&out["message"]), "{at}: the receipt");
                let sister = out["sister"].as_str().unwrap();
                let to_sister = !sister.is_empty() && guardians.iter().any(|g| g == sister);
                assert_eq!(relayed.len(), 1 + usize::from(to_sister), "{at}: who got it");
                assert!(relayed.iter().all(|r| r == sent), "{at}: the same receipt");
                if !id["publicKeyJwk"].is_null() {
                    let data = q(json!({ "q": "ackData", "child": id["deviceId"], "key": step["key"], "timestamp": step["timestamp"], "deliveryAt": delivery_at }));
                    assert!(holds(&id["publicKeyJwk"], &sent["signature"], data.as_str().unwrap()), "{at}: the child signed the core's string");
                }
            }
            "reseal" => {
                seen[6] += 1;
                let before = list(&step["outbox"]);
                store.put(&keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES, step["outbox"].as_str().unwrap().as_bytes()).unwrap();
                let plan = q(json!({ "q": "resealPlan", "child": step["child"] }));
                let sealed = plan["sealed"].as_u64().unwrap();
                let settings = list(&plan["settings"]);
                if sealed == 0 || step["mine"] != true || step["child"] == "" {
                    assert_eq!(ret["n"], 0, "{at}: nothing replaced");
                    assert_eq!(list(&ret["outbox"]), before, "{at}: all stays");
                } else {
                    let n = if settings.is_empty() { sealed } else { settings.len() as u64 };
                    assert_eq!(ret["n"], json!(n), "{at}: how many");
                    let after: Vec<Value> = before.into_iter().filter(|i| !settings.iter().any(|s| same(s, i))).collect();
                    assert_eq!(list(&ret["outbox"]), after, "{at}: the settings go");
                }
            }
            "resend" => {
                seen[7] += 1;
                let before = list(&step["outbox"]);
                store.put(&keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES, step["outbox"].as_str().unwrap().as_bytes()).unwrap();
                let refused = list(&q(json!({ "q": "refusedOf", "devices": step["ids"], "key": step["key"] })));
                assert_eq!(ret["n"], json!(refused.len()), "{at}: how many start again");
                let after = list(&ret["outbox"]);
                if q(json!({ "q": "resealed", "key": step["key"] })) == true {
                    let want: Vec<Value> = before.into_iter().filter(|i| !refused.iter().any(|r| same(r, i))).collect();
                    assert_eq!(after, want, "{at}: rebuilt, the old ones go");
                } else {
                    for i in &before {
                        let picked = refused.iter().any(|r| same(r, i));
                        let now = after.iter().find(|a| a["childId"] == i["childId"] && a["key"] == i["key"]).unwrap_or_else(|| panic!("{at}: an entry went"));
                        if picked {
                            assert!(now.get("refusedAt").is_none(), "{at}: it tries again");
                        } else {
                            assert_eq!(now, i, "{at}: untouched");
                        }
                    }
                }
            }
            other => panic!("{at}: unknown op {other}"),
        }
    }
    assert!(seen.iter().all(|n| *n > 0), "every kind of step ran: {seen:?}");
}
