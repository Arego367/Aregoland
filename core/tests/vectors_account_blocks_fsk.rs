//! The account card's soft blocks and age-level action parts (4455s) against
//! the web app's vectors (account-blocks-fsk.json; writer
//! `scripts/native-shared/vectors/account-blocks-fsk.ts`, written before the
//! web ran its rules on the core). Where the web signed a canonical string,
//! the signature it sent verifies over the core's string; the active block,
//! the self-block rule, the blocks set from reports (answers and stored
//! bytes), the level check, the error codes, the consent targets and the
//! anchor decision give the web's answers.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::formats::account::{public_from_jwk, verify_data};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn ask(&self, part: &str, q: Value) -> Result<Value, String> {
        self.m.query(Card::Account, json!({ part: q })).map_err(|e| e.to_string())
    }
}

fn signed(body: &Value, sig: &str, jwk_member: &str, data: &str) -> bool {
    let key = public_from_jwk(&body[jwk_member]).expect("a key in the body");
    verify_data(&key, body[sig].as_str().unwrap(), data)
}

#[test]
fn soft_blocks_and_fsk_actions_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/account-blocks-fsk.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let me = v["ids"]["me"].as_str().unwrap().to_string();
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    let mut r = Rig { m: AppModel::new(cx), store };
    let mut answers: Vec<Value> = Vec::new();
    let mut guardians = json!([]);
    let (mut signatures, mut checked) = (0, 0);
    for (i, step) in v["steps"].as_array().unwrap().iter().enumerate() {
        let at = format!("blocks/fsk step {i} {} {}", step["op"], step["label"]);
        let reqs = step["requests"].as_array().unwrap();
        let body = |n: usize| -> Value { reqs[n]["body"].as_str().map_or(Value::Null, |t| serde_json::from_str(t).unwrap()) };
        match step["op"].as_str().unwrap() {
            "answers" => answers = step["answers"].as_array().unwrap().clone(),
            "raw" => match step["value"].as_str() {
                Some(t) => r.store.put(&keys::AREGOLAND_SOFT_BLOCKS_SET_FROM_REPORTS, t.as_bytes()).unwrap(),
                None => r.store.remove(&keys::AREGOLAND_SOFT_BLOCKS_SET_FROM_REPORTS).unwrap(),
            },
            "set" => {
                let input = &step["input"];
                if reqs.is_empty() {
                    let own = r.ask("softBlocks", json!({ "q": "selfTarget", "target": input["device_id"], "setBy": input["set_by"], "caller": me })).unwrap();
                    assert_eq!(own, json!(true), "{at}: no request means a self block");
                } else {
                    let b = body(0);
                    let data = r.ask("softBlocks", json!({ "q": "canonSet", "caller": me, "device": input["device_id"], "scope": input["scope"], "target": input["scope_target"], "days": input["duration_days"], "sealed": b["reason_sealed"], "ts": b["timestamp"] })).unwrap();
                    assert!(signed(&b, "signature", "set_by_public_key_jwk", data.as_str().unwrap()), "{at}: the signature holds over the core's string");
                    signatures += 1;
                }
            }
            "revoke" => {
                let b = body(0);
                let id = step["label"].as_str().map(|l| if l == "revoked" { "b/1" } else { "b2" }).unwrap();
                let data = r.ask("softBlocks", json!({ "q": "canonRevoke", "caller": me, "id": id, "ts": b["timestamp"] })).unwrap();
                assert!(signed(&b, "signature", "revoked_by_public_key_jwk", data.as_str().unwrap()), "{at}");
                signatures += 1;
            }
            "active" => {
                let out = r.ask("softBlocks", json!({ "q": "active", "blocks": step["blocks"], "scope": step["scope"], "target": step["target"], "now": step["at"] }));
                match out {
                    Ok(o) => {
                        assert_eq!(step["error"], Value::Null, "{at}");
                        assert_eq!(o.as_str().map_or(Value::Null, |t| serde_json::from_str(t).unwrap()), step["ret"], "{at}");
                    }
                    Err(_) => assert_eq!(step["error"], json!("threw"), "{at}"),
                }
            }
            "selfTarget" => {
                let mut q = json!({ "q": "selfTarget" });
                for (from, to) in [("target", "target"), ("setBy", "setBy"), ("caller", "caller")] {
                    if !step[from].is_null() { q[to] = step[from].clone(); }
                }
                assert_eq!(r.ask("softBlocks", q).unwrap(), step["ret"], "{at}");
            }
            "saveReports" => {
                r.m.act(Card::Account, json!({ "softBlocks": { "op": "saveSetFromReports", "map": step["map"], "now": step["at"] } })).unwrap();
                let stored = r.store.get(&keys::AREGOLAND_SOFT_BLOCKS_SET_FROM_REPORTS).unwrap().map(|b| String::from_utf8(b).unwrap());
                assert_eq!(json!(stored), step["changed"]["aregoland_soft_blocks_set_from_reports"], "{at}: stored");
            }
            "loadReports" => {
                let out = r.ask("softBlocks", json!({ "q": "setFromReports", "now": step["at"] })).unwrap();
                assert_eq!(serde_json::from_str::<Value>(out.as_str().unwrap()).unwrap(), step["ret"], "{at}");
            }
            "selfSet" => {
                let ret = &step["ret"];
                if ret["errorCode"] == json!("fsk_level_invalid") {
                    let out = r.ask("fskActions", json!({ "q": "selfSet", "device": me, "level": step["level"], "timestamp": "t" })).unwrap();
                    assert_eq!(out, json!({ "invalid": true }), "{at}");
                } else {
                    let b = body(0);
                    let out = r.ask("fskActions", json!({ "q": "selfSet", "device": me, "level": step["level"], "timestamp": b["timestamp"] })).unwrap();
                    assert!(signed(&b, "signature", "public_key_jwk", out["data"].as_str().unwrap()), "{at}");
                    signatures += 1;
                    let a = &answers[0];
                    if a.is_object() && a["status"] != json!(200) {
                        let mut q = json!({ "q": "httpError", "status": a["status"] });
                        if let Some(bd) = a.get("body") { q["body"] = json!(bd.to_string()); }
                        assert_eq!(r.ask("fskActions", q).unwrap(), ret["errorCode"], "{at}: the error code");
                    }
                }
            }
            "guardians" => guardians = json!(["G1", "", "P1", "G2"]),
            "link" => {
                let pending: Value = serde_json::from_str(step["changed"]["aregoland_child_link_pending"].as_str().unwrap()).unwrap();
                let entry = pending.as_array().and_then(|a| a.last()).cloned().unwrap_or_else(|| pending.clone());
                let asked: Vec<Value> = entry["consentRequests"].as_array().map_or(Vec::new(), |l| l.iter().map(|c| c["guardianId"].clone()).collect());
                let out = r.ask("fskActions", json!({ "q": "consentTargets", "guardians": guardians.to_string(), "parent": "P1" })).unwrap();
                assert_eq!(serde_json::from_str::<Value>(out.as_str().unwrap()).unwrap(), json!(asked), "{at}");
            }
            "anchor" => {
                assert_eq!(r.ask("fskActions", json!({ "q": "anchor", "child": false, "hasHash": false })).unwrap(), json!("none"), "{at}");
                assert!(reqs.is_empty() && step["changed"].as_object().unwrap().is_empty(), "{at}");
            }
            _ => continue,
        }
        checked += 1;
    }
    assert!(signatures >= 9 && checked >= 50, "{signatures} signatures, {checked} steps");
}
