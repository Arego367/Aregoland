//! The account card's succession graph, against the web app's vectors
//! (account-key-lineage.json, 3906ae; writer
//! `scripts/native-shared/vectors/account-key-lineage.ts`, written before the
//! web ran them on the core): every step goes through card 2's JSON face
//! exactly as the adapter `account-key-lineage.ts` calls it (part `lineage`),
//! and the answer and the stored string must be the web's. One model per
//! scenario: the session's graph and memos carry from step to step as they
//! did in the web's run. Making successions is the web's (WebCrypto); the
//! core checks them.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const CHANGED: &str = "aregoland-account-key-lineage-changed";

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/account-key-lineage.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_792_584_000_000) };
    Rig { m: AppModel::new(cx), store }
}

impl Rig {
    fn ask(&self, q: Value) -> Result<Value, String> {
        self.m.query(Card::Account, json!({ "lineage": q })).map_err(|e| e.to_string())
    }
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "lineage": a })).map_err(|e| e.to_string())
    }
    fn stored(&self) -> Value {
        self.store.get(&keys::AREGOLAND_ACCOUNT_KEY_LINEAGE).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
    }
}

/// `{ q|op: name, member: <wire text>… }` with the members the step carried.
fn payload(tag: &str, name: &str, step: &Value, members: &[&str]) -> Value {
    let mut m = Map::new();
    m.insert(tag.into(), json!(name));
    for k in members {
        if let Some(t) = step.get(format!("{k}Text")) {
            m.insert((*k).into(), t.clone());
        }
    }
    Value::Object(m)
}

#[test]
fn account_key_lineage_vectors() {
    let doc = vectors();
    let mut checked = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        for step in sc["steps"].as_array().unwrap() {
            let op = step["op"].as_str().unwrap();
            let what = format!("{} {op} {}", sc["name"], step.to_string().chars().take(240).collect::<String>());
            let res = match op {
                "raw" => {
                    match &step["value"] {
                        Value::Null => r.store.remove(&keys::AREGOLAND_ACCOUNT_KEY_LINEAGE).unwrap(),
                        Value::String(t) => r.store.put(&keys::AREGOLAND_ACCOUNT_KEY_LINEAGE, t.as_bytes()).unwrap(),
                        other => panic!("{other}"),
                    }
                    r.act(json!({ "op": "reset" }))
                }
                "reset" => r.act(json!({ "op": "reset" })),
                "prime" => r.act(json!({ "op": "prime" })),
                "absorb" => {
                    let mut p = payload("op", "absorb", step, &["raw"]);
                    p["origin"] = step["origin"].clone();
                    let out = r.act(p);
                    let told = step["events"].as_array().unwrap().iter().any(|e| e["type"] == CHANGED);
                    let learned = out.as_ref().ok().and_then(Value::as_u64).unwrap_or(0);
                    assert_eq!(told, learned > 0, "{what}: the page is told only when something new was learned");
                    out
                }
                "wellFormed" => r.ask(payload("q", "wellFormed", step, &["r"])),
                "verify" => r.ask(payload("q", "verify", step, &["raw"])),
                "fingerprint" => r.ask(payload("q", "fingerprint", step, &["jwk"])),
                "carried" => r.ask(payload("q", "carried", step, &["chain"])),
                "accepts" => r.ask(json!({ "q": "accepts", "verdict": step["verdict"] })),
                "retired" => r.ask(payload("q", "retired", step, &["jwk", "extra"])),
                "judge" => {
                    let mut p = payload("q", "judge", step, &["candidate", "extra"]);
                    p["pin"] = step["pin"].clone();
                    r.ask(p)
                }
                "converged" => r.ask(payload("q", "converged", step, &["current", "carried"])),
                "ambiguous" => r.ask(payload("q", "ambiguous", step, &["pin"])),
                "contested" => r.ask(payload("q", "contested", step, &["jwk", "extra"])),
                "retiredSync" => r.ask(payload("q", "retiredSync", step, &["jwk"])),
                "headCanonSync" => r.ask(payload("q", "headCanonSync", step, &["jwk"])),
                other => panic!("no op {other}"),
            };
            let threw = step["error"].as_str() == Some("threw");
            match res {
                Ok(v) => {
                    assert!(!threw, "{what}: the web threw, the core answered {v}");
                    assert_eq!(v, step["ret"], "{what}: answer");
                }
                Err(e) => assert!(threw, "{what}: the core refused: {e}"),
            }
            assert_eq!(r.stored(), step["after"], "{what}: stored");
            checked += 1;
        }
    }
    assert!(checked > 400, "{checked} steps");
}
