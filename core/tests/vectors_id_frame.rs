//! The live line's id frame against the web app's vectors (id-frame.json,
//! 4931h; writer `scripts/native-shared/vectors/id-frame.ts`, written from
//! `p2p-manager.ts` before its id-frame rules ran on the core, the methods on
//! the real manager with real identities). Every step replays through card
//! App's part `idframe` as the adapter asks it: what each introduction
//! changed (the contact, the learned key and name, the capabilities, the key
//! packages), how each introduction left (asked for the name or not, the
//! way, the name debt), whether a peer may see my name, the relayed
//! introductions held without a key, the ICE candidates held before the
//! answer (5399; the 1:1 call, a house call peer and the own-device mesh
//! hold by the same rule, 5410) and the Olm reintroduction's minute.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/id-frame.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "idframe": { "q": q, "a": a.to_string() } })).unwrap()
}

fn parse(v: &Value) -> Value {
    serde_json::from_str(v.as_str().unwrap()).unwrap()
}

#[test]
fn every_introduction_as_the_web_handled_it() {
    let doc = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 25);
    let mut kinds = std::collections::BTreeSet::new();
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let f = s["fn"].as_str().unwrap();
        kinds.insert(f.to_string());
        match f {
            "take" => {
                let info = parse(&s["info"]);
                let peer = parse(&s["peer"]);
                // The writer's peer P has key `peer`; O was introduced with its own key or none.
                let key = info["publicKeyJwk"].as_str();
                let self_cert = s["selfCert"] == true;
                let peer_text = match peer.as_str() {
                    Some("P") => json!("P"),
                    Some("O") => json!("O"),
                    _ => Value::Null,
                };
                // Ids as the writer labels them: P and O stand for the two device ids.
                let label = parse(&s["device"]);
                let kps = info.get("mlsKeyPackages").and_then(Value::as_array).map_or(0, Vec::len);
                let a = |f: Value| json!({
                    "deviceId": label, "hasKey": key.is_some(), "hasName": info.get("displayName").is_some_and(|n| n.as_str().is_some_and(|t| !t.is_empty())),
                    "nameWithheld": info.get("nameWithheld") == Some(&json!(true)), "peer": peer_text, "hasBundle": info.get("signalBundle").is_some(),
                    "hasStore": s["store"], "keyPackages": kps, "f": f,
                });
                let mut t = ask(&m, "take", a(json!({})));
                if t.get("need").is_some() {
                    t = ask(&m, "take", a(json!({ "selfCert": self_cert })));
                }
                let log = parse(&s["log"]);
                let contacted = log.as_array().unwrap().iter().any(|e| e[0] == "contact");
                assert_eq!(t["contact"], json!(contacted), "{name}: the contact");
                if contacted {
                    let shown = log.as_array().unwrap().iter().find(|e| e[0] == "contact").unwrap()[2].clone();
                    assert_eq!(t["noName"], json!(shown == json!("")), "{name}: a withheld name stands as none");
                }
                let learned = parse(&s["learned"]);
                assert_eq!(t["learnKey"], json!(learned[0] == "key"), "{name}: the key learned");
                let caps = parse(&s["caps"]);
                assert_eq!(t["caps"], json!(!caps[0].is_null()), "{name}: the capabilities taken");
                assert_eq!(t["keyPackages"], parse(&s["packages"]), "{name}: the key packages");
            }
            "send" => {
                let line = parse(&s["line"]);
                let has = |k: &str| line.as_array().unwrap().iter().any(|x| x == k);
                let ways = parse(&s["ways"]);
                let plan = ask(&m, "send", json!({
                    "channelOpen": ways["channel"], "wsOpen": ways["ws"], "hasKey": has("sessionKey"), "hasSession": has("signalSession"),
                    "hasPayload": s.get("noPayload").is_none(), "via": s["via"], "own": has("own"),
                }));
                let out = parse(&s["out"]);
                let asked = s["asked"].as_u64().unwrap();
                if plan["go"] != true {
                    assert_eq!(out, json!([]), "{name}");
                    assert_eq!(parse(&s["owed"]), json!("unset"), "{name}: no debt set");
                    continue;
                }
                assert_eq!(plan["askName"], json!(asked == 1), "{name}: the name asked");
                if !plan["owed"].is_null() {
                    assert_eq!(parse(&s["owed"]), plan["owed"], "{name}: the name debt");
                }
                if let Some(last) = out.as_array().unwrap().last() {
                    assert_eq!(last[0], plan["path"], "{name}: the way");
                }
            }
            "visible" => {
                let peer = parse(&s["peer"]);
                let mut fct = serde_json::Map::new();
                let v = loop {
                    let o = ask(&m, "nameVisible", json!({ "f": fct }));
                    if let Some(v) = o.get("v") {
                        break v.clone();
                    }
                    for n in o["need"].as_array().unwrap() {
                        match n.as_str().unwrap() {
                            "peer" if peer == "throws" => {
                                fct.insert("threw".into(), json!(true));
                            }
                            "peer" => {
                                fct.insert("peer".into(), peer.clone());
                            }
                            // A fresh device: new contacts and contacts see the personal field, no own devices.
                            "newPersonal" | "contactPersonal" => {
                                fct.insert(n.as_str().unwrap().into(), json!(true));
                            }
                            "ownDevice" => {
                                fct.insert("ownDevice".into(), json!(false));
                            }
                            other => panic!("{other}"),
                        }
                    }
                };
                assert_eq!(v, parse(&s["ret"]), "{name}");
            }
            "relay" => {
                let mut held = 0;
                let mut marks = Vec::new();
                let mut processed = 0;
                for i in 0..6 {
                    let h = ask(&m, "relayHold", json!({ "hasKey": false, "hasSession": false, "held": held }));
                    if h == "hold" {
                        held += 1;
                    }
                    marks.push(json!([format!("p{i}"), held, processed]));
                }
                if ask(&m, "relayHold", json!({ "hasKey": true, "hasSession": false, "held": held })) == "process" {
                    processed += 1;
                }
                marks.push(json!(["with a key", held, processed]));
                assert_eq!(Value::Array(marks), parse(&s["marks"]), "{name}");
            }
            "ice" => {
                // 5399/5410: before the answer every candidate is held, the core naming how many of
                // the oldest go first; at the answer the hold is added in order; after it, one goes
                // straight in. The live line, the 1:1 call, a house call peer and the own-device
                // mesh write the same marks (a house peer has no "without a line" and its flush
                // stands in the SDP handling, so its step ends with the hold still standing).
                let want = parse(&s["marks"]);
                let mut held: Vec<String> = Vec::new();
                let mut added: Vec<String> = Vec::new();
                let mut marks = Vec::new();
                for mark in want.as_array().expect("marks") {
                    let label = mark[0].as_str().expect("label").to_string();
                    let cand = label.split(' ').next().unwrap().to_string();
                    if label.ends_with("without a line") || label.ends_with("before the answer") {
                        let drop = ask(&m, "iceHold", json!({ "held": held.len() })).as_u64().unwrap() as usize;
                        held.drain(..drop.min(held.len()));
                        held.push(cand);
                    } else if label == "the answer" {
                        added.append(&mut held);
                    } else if label.ends_with("after the answer") {
                        added.push(cand);
                    } else {
                        panic!("{name}: mark {label}");
                    }
                    marks.push(json!([label, held.len(), added.len()]));
                }
                assert_eq!(Value::Array(marks), want, "{name}");
                assert_eq!(json!(added), parse(&s["added"]), "{name}: every candidate added, in order");
            }
            "reintro" => {
                let marks = parse(&s["marks"]);
                let mut clock = 1_800_000_000_000.0_f64;
                let mut sent = 0;
                let mut got = Vec::new();
                for (label, olm, key) in [("no Olm line", false, true), ("no ECDH key", true, false), ("the first time", true, true)] {
                    let go = ask(&m, "reintro", json!({ "olmLine": olm, "hasKey": key, "at": null, "now": clock })) == true;
                    if go {
                        sent += 1;
                    }
                    got.push(json!([label, sent, go]));
                }
                let mut at: Option<f64> = None;
                for (label, dt) in [("once", 0.0), ("at once again", 0.0), ("59.999 s", 59_999.0), ("60 s", 1.0)] {
                    clock += dt;
                    let go = ask(&m, "reintro", json!({ "olmLine": true, "hasKey": true, "at": at, "now": clock })) == true;
                    if go {
                        sent += 1;
                        at = Some(clock);
                    }
                    got.push(json!([label, sent, at == Some(clock)]));
                }
                assert_eq!(Value::Array(got), marks, "{name}");
            }
            other => panic!("{name}: {other}"),
        }
    }
    assert_eq!(kinds.len(), 6, "{kinds:?}");
}
