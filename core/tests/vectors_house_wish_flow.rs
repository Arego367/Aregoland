//! Card 6's Wünsche flow rules (5202e, `core/src/cards/house/wishes_flow.rs`)
//! against the web app's vectors (house-wish-flow.json; writer
//! `scripts/native-shared/vectors/house-wish-flow.ts`, written before
//! `space-wishes.ts` and `space-wishes-rules.ts` ran them on the core).
//! Replayed here: the granted nodes a record and a member's request go to
//! sealed (the house line's reach and the grants as each step held them),
//! which members' own names stand in the roster and how an own device's key
//! is chosen, which verdicts woke the members, what followed a decision, and
//! the rule defaults and limits. The rest (the founder's pushes, the
//! signatures, the stores) is held byte for byte through the web adapter.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const S: &str = "space-5202e";

fn model(grants: &[(&str, bool)]) -> AppModel {
    let store = Arc::new(MemoryStore::default());
    let list: Vec<Value> = grants.iter().map(|(n, moderates)| json!({
        "id": format!("node:{n}"), "spaceId": S, "updatedAt": "2026-10-01T10:00:00.000Z", "nodeId": n,
        "nodeKeyJwk": { "kty": "EC", "crv": "P-256", "x": "x", "y": "y" }, "label": "K", "moderates": moderates, "byId": "@F", "writeProof": { "v": 1 },
    })).collect();
    store.put(&LocalKey::known("aregoland_space_wish_nodes").unwrap(), Value::Array(list).to_string().as_bytes()).unwrap();
    AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn roles(m: &AppModel, op: &str, args: Value) -> Value {
    let mut q = Map::new();
    q.insert("q".into(), json!(op));
    q.insert("clock".into(), json!("0"));
    for (k, v) in args.as_object().unwrap() {
        q.insert(k.clone(), Value::String(v.to_string()));
    }
    match m.query(Card::House, json!({ "roles": q })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        v => panic!("{op}: no answer text: {v}"),
    }
}

fn text(st: &Value, k: &str) -> Option<Value> {
    st.get(k).and_then(Value::as_str).map(|t| serde_json::from_str(t).unwrap())
}

fn strs(v: Option<Value>) -> Vec<String> {
    v.map(|v| v.as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect()).unwrap_or_default()
}

fn targets(m: &AppModel, reached: &[String], also: Value) -> Value {
    let space = json!({ "id": S, "founderId": "@F" });
    let t = roles(m, "wishSealedTargets", json!({ "space": space, "reached": reached, "alsoGrant": also }));
    json!(t.as_array().unwrap().iter().map(|n| n["nodeId"].clone()).collect::<Vec<_>>())
}

#[test]
fn house_wish_flow_vectors() {
    let p = format!("{}/../native/shared/generated/vectors/house-wish-flow.json", env!("CARGO_MANIFEST_DIR"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let mut n = 0;
    let mut grants: Vec<String> = Vec::new();
    let mut who = String::new();
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut names: Map<String, Value>;
        for st in sc["steps"].as_array().unwrap() {
            let rec: Value = serde_json::from_str(st["ret"].as_str().unwrap()).unwrap();
            if let Some(g) = text(st, "grants") {
                grants = strs(Some(g));
            }
            let line = strs(text(st, "line"));
            let refused = strs(text(st, "refuse"));
            let reached: Vec<String> = line.iter().filter(|x| !refused.contains(x)).cloned().collect();
            match st["op"].as_str().unwrap() {
                "as" => who = text(st, "who").unwrap().as_str().unwrap().to_string(),
                "house" => grants.clear(),
                "post" if text(st, "noSession").is_none() => {
                    let g: Vec<(&str, bool)> = grants.iter().map(|x| (x.as_str(), true)).collect();
                    assert_eq!(targets(&model(&g), &reached, Value::Null), rec["posts"], "{st}");
                    n += 1;
                }
                "grant" if text(st, "moderates") == Some(json!(false)) => {
                    // The new grant replaces its node's old one and is no moderating grant.
                    let node = text(st, "node").unwrap();
                    let mut g: Vec<(&str, bool)> = grants.iter().filter(|x| **x != node).map(|x| (x.as_str(), true)).collect();
                    g.push((node.as_str().unwrap(), false));
                    let also = json!({ "nodeId": node, "moderates": false, "byId": "@F", "writeProof": { "v": 1 } });
                    assert_eq!(targets(&model(&g), &reached, also), rec["posts"], "{st}");
                    n += 1;
                }
                "request" if who == "A" => {
                    let g: Vec<(&str, bool)> = grants.iter().map(|x| (x.as_str(), true)).collect();
                    assert_eq!(targets(&model(&g), &reached, Value::Null), rec["posts"], "{st}");
                    n += 1;
                }
                "roster" => {
                    let m = model(&[]);
                    // Each roster step sets the house's names anew (none = the defaults).
                    names = text(st, "names").map(|g| g.as_object().unwrap().clone()).unwrap_or_default();
                    let defaults = [("@F", "Fritz"), ("@M", "Mona"), ("@A", "Anna"), ("@B", "Bert")];
                    for (row, (id, dflt)) in rec["ret"].as_array().unwrap().iter().zip(defaults) {
                        assert_eq!(row[0], json!(id), "{st}");
                        let given = names.get(&id[1..]).cloned().unwrap_or(json!(dflt));
                        if roles(&m, "wishRosterNameStands", json!({ "given": given })) == json!(true) {
                            assert_eq!(row[1], given, "{st}");
                        } else {
                            assert_ne!(row[1], given, "{st}");
                        }
                    }
                    // The own device: its public key while its private key is here, nothing without a seal certificate.
                    let me_row = rec["ret"].as_array().unwrap().iter().find(|r| r[0] == json!(format!("@{who}"))).unwrap();
                    let has_private = text(st, "sealCert").is_none();
                    let pick = roles(&m, "wishSealKeyPick", json!({ "own": true, "ownPrivate": has_private, "ownPublic": { "kty": "EC" }, "sealCert": null }));
                    assert_eq!(pick != Value::Null, !me_row[4].as_array().unwrap().is_empty(), "{st}");
                    n += 1;
                }
                "verdicts" => {
                    let items = strs(text(st, "items"));
                    let results: Vec<Value> = rec["ret"].as_array().unwrap().iter().zip(&items).map(|(signed, id)| {
                        json!({ "ok": true, "record": { "itemId": id, "writeProof": if *signed == json!(true) { json!({ "v": 1 }) } else { Value::Null } } })
                    }).collect();
                    let sent = roles(&model(&[]), "wishVerdictsSent", json!({ "results": results }));
                    if sent.as_array().unwrap().is_empty() {
                        assert_eq!(rec["woken"], json!([]), "{st}");
                    } else {
                        assert_eq!(rec["woken"], json!([sent]), "{st}");
                    }
                    n += 1;
                }
                "decide" => {
                    let outcome = text(st, "outcome").unwrap();
                    let result = json!({ "ok": rec["ret"] == "ok", "record": { "personId": "@B" } });
                    let next = roles(&model(&[]), "wishAfterWrite", json!({ "writer": "decideWishReport", "input": { "outcome": outcome }, "result": result }));
                    assert_eq!(next["hide"] == json!(true), rec["stores"].get("_hides").is_some(), "{st}");
                    if rec["stores"].get("_locks").is_some() {
                        assert_eq!(next["lockFor"], json!("@B"), "{st}");
                    }
                    if next["lockFor"] == Value::Null {
                        assert!(rec["stores"].get("_locks").is_none(), "{st}");
                    }
                    n += 1;
                }
                "ruleValues" => {
                    let v = roles(&model(&[]), "wishRuleValues", json!({}));
                    assert_eq!(v["defaults"], rec["ret"]["defaults"], "{st}");
                    assert_eq!(v["limits"], rec["ret"]["limits"], "{st}");
                    let keys: Vec<&String> = v["limits"].as_object().unwrap().keys().collect();
                    let mut want: Vec<String> = rec["ret"]["keys"].as_array().unwrap().iter().map(|k| k.as_str().unwrap().to_string()).collect();
                    want.sort();
                    let mut have: Vec<String> = keys.into_iter().cloned().collect();
                    have.sort();
                    assert_eq!(have, want, "{st}");
                    n += 1;
                }
                _ => {}
            }
        }
    }
    assert_eq!(n, 24);
}
