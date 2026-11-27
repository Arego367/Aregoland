//! The live line's Olm frame type against the web app's vectors
//! (olm-frame.json, 4931aj; writer `scripts/native-shared/vectors/olm-frame.ts`,
//! written from `p2p-manager.ts` before these rules ran on the core: Bob's
//! real manager decrypting real Olm frames of Alice and an unbound sender,
//! and taking Alice's real introduction with her signed bundle). Every frame
//! is asked of card App's part `idframe` as the adapter asks it: a pre-key
//! message granted first use (and, read, noted the peer's session) exactly
//! when the core says so, a lost session asked the repair only where the
//! core allows one, a read frame flushed where the core says, and a verified
//! bundle moved the line to Olm where the core chooses it.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/olm-frame.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "idframe": { "q": q, "a": a.to_string() } })).unwrap()
}

#[test]
fn every_olm_frame_as_the_web_took_it() {
    let doc = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 14);
    // The steps that read the first frame on their line.
    let first_on_line = ["a pre-key message opens the line", "a normal message on a fresh line", "a pre-key message of an unbound sender"];
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let calls: Value = serde_json::from_str(s["calls"].as_str().unwrap()).unwrap();
        let has = |c: &str| calls.as_array().unwrap().iter().any(|x| x == c);
        if let Some(rest) = name.strip_prefix("bundle: ") {
            let verified = !rest.contains("without Olm keys") && !rest.contains("no object");
            let k = ask(&m, "bundleOlm", json!({ "verifiedOlm": verified, "onOlm": s["onOlm"] }));
            assert_eq!(k["choose"], json!(has("chooseOlm")), "{name}: the Olm choice");
            continue;
        }
        let door: Value = serde_json::from_str(s["door"].as_str().unwrap()).unwrap();
        let ops: Vec<&str> = door.as_array().unwrap().iter().map(|e| e[0].as_str().unwrap()).collect();
        let t = s["type"].clone();
        let kind = ask(&m, "olmType", json!({ "type": t }));
        assert_eq!(kind["preKey"], json!(ops.contains(&"grant")), "{name}: the first-use grant");
        let ret = s["ret"].as_str().unwrap();
        if ret.starts_with("read") {
            assert_eq!(kind["preKey"], json!(ops.contains(&"peerOpened")), "{name}: the peer's session noted");
            let r = ask(&m, "olmRead", json!({ "converged": first_on_line.contains(&name), "restarted": false }));
            assert_eq!(r["flush"], json!(has("flush")), "{name}: the flush");
        } else {
            assert!(!ops.contains(&"peerOpened"), "{name}: nothing noted for an unread frame");
            let error = match ret {
                "threw OlmNoSessionError" => "noSession",
                "threw OlmUntrustedError" => "untrusted",
                "threw OlmStaleKeyError" => "stale",
                _ => "other",
            };
            let f = ask(&m, "olmFailed", json!({ "type": t, "error": error }));
            if ops.contains(&"repair") {
                assert_eq!(f["repair"], json!(true), "{name}: a repair the core allows");
            }
            if f["repair"] != json!(true) {
                assert!(!ops.contains(&"repair") && !has("introduction"), "{name}: no repair");
            }
            assert_eq!(f["reintroduce"], json!(false), "{name}");
        }
    }
}
