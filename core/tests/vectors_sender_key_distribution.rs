//! Sending sender keys against the web app's vectors (sender-key-distribution.json,
//! 4930h; writer `scripts/native-shared/vectors/sender-key-distribution.ts`,
//! written from `sender-key-distribution.ts` and `sender-key-reader-watch.ts`
//! before they ran on the core, on real Olm, identity and stores with the
//! server played). The steps whose decision inputs the writer recorded
//! (`input`) replay through card App's part `skdist`: who reads a channel;
//! a distribution's targets (the house's nodes their own way, never this
//! device — the delivered and skipped devices are exactly the targets, and a
//! node without a line is skipped); an incoming share's gates and inner form.
//! The rest of the line (reconcile, rotations, the watch's pass) is the web's
//! own byte-identity proof; its decisions are held by
//! `core/tests/attack_sender_key_distribution.rs`.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/sender-key-distribution.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "skdist": { "q": q, "a": a.to_string() } })).unwrap()
}

#[test]
fn every_recorded_decision_as_the_web_took_it() {
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 60);
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let (mut reads, mut splits, mut incoming) = (0, 0, 0);
    for s in steps {
        let Some(input) = s.get("input").and_then(Value::as_str) else { continue };
        let input: Value = serde_json::from_str(input).unwrap();
        let name = s["name"].as_str().unwrap();
        let ret: Value = serde_json::from_str(s["ret"].as_str().unwrap()).unwrap_or(Value::Null);
        if name.starts_with("reads:") {
            reads += 1;
            assert_eq!(ask(&m, "canRead", json!({ "member": input["member"], "channel": input["channel"] })), ret, "{name}");
        } else if name.starts_with("distribute:") {
            splits += 1;
            let t = ask(&m, "split", json!({ "memberIds": input["memberIds"], "me": input["me"] }));
            let mut targets: Vec<Value> = t["nodes"].as_array().unwrap().iter().chain(t["recipients"].as_array().unwrap()).cloned().collect();
            let mut got: Vec<Value> = ret["delivered"].as_array().unwrap().iter().chain(ret["skipped"].as_array().unwrap()).cloned().collect();
            targets.sort_by_key(|v| v.to_string());
            got.sort_by_key(|v| v.to_string());
            assert_eq!(targets, got, "{name}: the targets are exactly the delivered and skipped");
            for n in t["nodes"].as_array().unwrap() {
                assert!(ret["skipped"].as_array().unwrap().contains(n), "{name}: a node without a line is skipped");
            }
        } else if name.starts_with("incoming:") {
            incoming += 1;
            let gate = ask(&m, "incoming", json!({ "envelope": { "sender_device_id": input["sender"], "olm_message": if input["olm"] == json!(true) { json!({ "type": 0, "body": "x" }) } else { Value::Null } }, "me": input["me"] }));
            let taken = gate == json!(true) && !ask(&m, "incomingInner", json!({ "inner": input["inner"] })).is_null();
            assert_eq!(json!(taken), ret, "{name}");
        }
    }
    assert!(reads >= 36 && splits == 5 && incoming == 7, "{reads} reads, {splits} splits, {incoming} incoming");
}
