//! The gate for a roster's key-succession chain against the web app's
//! vectors (lineage-gate.json, 4931ai; writer
//! `scripts/native-shared/vectors/lineage-gate.ts`, written from
//! `p2p-manager.ts` before the gate ran on the core, the real `onDeviceRoster`
//! wrapper with the contact list and device directory played at the door).
//! Every roster is asked of card App's part `signalrx` (`lineage`) as the
//! adapter asks it — the list partner first, the device directory only
//! after a no — and the chain is absorbed under the line's peer exactly
//! when the core says so; the roster reaches its handler every time.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/lineage-gate.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, a: Value) -> Value {
    m.query(Card::App, json!({ "signalrx": { "q": "lineage", "a": a.to_string() } })).unwrap()
}

#[test]
fn every_chain_as_the_web_took_it() {
    let doc = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let peer = doc["peer"].clone();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 20);
    let (mut took, mut refused) = (0, 0);
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let msg: Value = serde_json::from_str(s["msg"].as_str().unwrap()).unwrap();
        let rel: Value = serde_json::from_str(s["rel"].as_str().unwrap()).unwrap();
        let handed: Value = serde_json::from_str(s["handed"].as_str().unwrap()).unwrap();
        let absorbed: Value = serde_json::from_str(s["absorbed"].as_str().unwrap()).unwrap();
        assert_eq!(handed.as_array().unwrap().len(), 1, "{name}: the roster reaches its handler");
        let has_peer = rel.get("peer") != Some(&json!(false));
        let mut a = json!({ "peer": has_peer });
        if let Some(l) = msg.get("accountKeyLineage") {
            a["lineage"] = l.clone();
        }
        let mut k = ask(&m, a.clone());
        if k.get("need").is_some() {
            let mut f = json!({ "rosterPeer": rel.get("contact") == Some(&json!(true)) });
            a["f"] = f.clone();
            k = ask(&m, a.clone());
            if k.get("need").is_some() {
                f["contactDevice"] = json!(rel.get("listed").is_some_and(|l| !l.is_null()));
                a["f"] = f;
                k = ask(&m, a);
            }
        }
        if k["v"] == json!("absorb") {
            took += 1;
            let got = absorbed.as_array().unwrap();
            assert_eq!(got.len(), 1, "{name}: one chain absorbed");
            assert_eq!(got[0][1], peer, "{name}: filed under the line's peer");
            let raw: Value = serde_json::from_str(got[0][2].as_str().unwrap()).unwrap();
            assert_eq!(raw, msg["accountKeyLineage"], "{name}: the chain as it came");
        } else {
            refused += 1;
            assert_eq!(absorbed, json!([]), "{name}: {k}");
        }
    }
    assert!(took >= 4 && refused >= 10, "{took} {refused}");
}
