//! Card 6's rigged house rules (5202az, `core/src/cards/house/rigged_rules.rs`)
//! against the web app's vectors (house-rigged-rules.json; writer
//! `scripts/native-shared/vectors/house-rigged-rules.ts`, written before the
//! four files asked the core over a real founder, signed node grants, real
//! node keys and real v2 bundles). Each step is rebuilt here from what the
//! writer handed in: the granted readers from the grants (a withdrawn grant
//! is the newest and inactive), the node list as the server gave it, the
//! bundles by their part (the same signed form signs the same in the rig),
//! the own row of a farewell. The cluster rule is replayed by
//! `vectors_house_member_devices.rs`'s file.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const N1: &str = "node-AAAAAAAAAAAAAAAAAAAAAA";
const ME: &str = "me-device";

fn ask(m: &AppModel, op: &str, args: Value) -> Value {
    let mut answers = Map::new();
    for _ in 0..10 {
        let mut q: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        q.insert("q".into(), json!(op));
        q.insert("clock".into(), json!("0"));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let out = m.query(Card::House, json!({ "roles": q })).unwrap();
        let Some(need) = out.get("need").and_then(Value::as_array) else {
            return serde_json::from_str(out.as_str().unwrap()).unwrap();
        };
        for n in need {
            assert_eq!(n["fn"], json!("canon"));
            let b: Value = serde_json::from_str(n["args"][0].as_str().unwrap()).unwrap();
            // `canonicalBundleString`: the signed part, without the signature.
            let canon = json!({ "v": b["v"], "deviceId": b["deviceId"], "registrationId": b["registrationId"], "olm": b["olm"] }).to_string();
            answers.insert(n["key"].as_str().unwrap().into(), json!(canon));
        }
    }
    panic!("{op}: still asking");
}

fn bundle(fallback: &str) -> Value {
    json!({ "v": 2, "deviceId": "peer", "registrationId": 4242, "olm": { "identityKey": "ik", "fallbackKey": fallback }, "accountSig": format!("sig-{fallback}") })
}

fn row(role: &str) -> Value {
    match role {
        "\"device\"" => json!({ "deviceId": "main-of-me", "role": "admin", "memberDevices": { "devices": [{ "deviceId": ME }] } }),
        "\"absent\"" => json!({ "deviceId": ME, "roles": ["member"] }),
        // The row as `loadSpaces` reads it: a stored `member` is a `guest` there.
        "\"member\"" => json!({ "deviceId": ME, "role": "guest" }),
        r => json!({ "deviceId": ME, "role": serde_json::from_str::<Value>(r).unwrap() }),
    }
}

#[test]
fn house_rigged_rules_vectors() {
    let p = format!("{}/../native/shared/generated/vectors/house-rigged-rules.json", env!("CARGO_MANIFEST_DIR"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let mut known: Option<Value> = None;
    let mut n = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        for st in sc["steps"].as_array().unwrap() {
            let want: Value = serde_json::from_str(st["ret"].as_str().unwrap()).unwrap();
            let arg = |k: &str| -> Value { serde_json::from_str(st[k].as_str().unwrap()).unwrap() };
            match st["op"].as_str().unwrap() {
                "lists" => {
                    let readers = if arg("grants") == json!("granted") { json!([N1]) } else { json!([]) };
                    let first = ask(&m, "houseListsKeptBy", json!({ "readers": readers, "asked": false }));
                    let nodes = if arg("nodes") == json!("fails") { Value::Null } else { arg("nodes") };
                    let keeps = if first.is_null() { ask(&m, "houseListsKeptBy", json!({ "readers": readers, "nodes": nodes, "asked": true })) } else { first.clone() };
                    assert_eq!(json!({ "keeps": keeps, "listFetched": first.is_null() }), want, "{st}");
                }
                "page" => {
                    let nodes: Vec<Value> = arg("nodes").as_array().unwrap().iter().map(|x| {
                        let mut x = x.clone();
                        if x.get("public_key").is_none() {
                            x["public_key"] = json!(json!({ "kty": "EC" }).to_string());
                        }
                        x
                    }).collect();
                    let got = ask(&m, "siteHouseWideNodes", json!({ "nodes": nodes }));
                    let ids: Vec<Value> = got.as_array().unwrap().iter().map(|x| x["nodeId"].clone()).collect();
                    assert_eq!(json!({ "posted": ids }), want, "{st}");
                }
                "bundle" => {
                    let verified = match arg("offer").as_str().unwrap() {
                        "first" => {
                            known = None;
                            Some(bundle("f2"))
                        }
                        "same" | "resigned" => Some(bundle("f2")),
                        "rotated" => Some(bundle("f3")),
                        _ => None,
                    };
                    match verified {
                        Some(v) => {
                            let learned = ask(&m, "bundleIsNew", json!({ "known": known.clone().unwrap_or(Value::Null), "verified": v }));
                            assert_eq!(json!({ "ok": true, "learned": learned }), want, "{st}");
                            known = Some(v);
                        }
                        // An offer without its key never reaches the rule.
                        None => assert_eq!(want, json!({ "ok": false, "learned": false })),
                    }
                }
                "farewell" => {
                    let bumps = want["bumps"].as_array().unwrap();
                    // The founder's house plans no farewell (planSpaceFarewell).
                    if !bumps.is_empty() {
                        let members = json!([row(st["role"].as_str().unwrap()), { "deviceId": "other", "role": "member" }]);
                        assert_eq!(&ask(&m, "farewellRoleOf", json!({ "members": members, "myDeviceId": ME })), &bumps[0], "{st}");
                    }
                }
                op => panic!("no op {op}"),
            }
            n += 1;
        }
    }
    assert_eq!(n, 28);
}
