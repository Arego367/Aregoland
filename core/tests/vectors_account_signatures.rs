//! The joined key's proof and the WebAuthn hull's DER signature, against the
//! web app's vectors (account-signatures.json, 3906d; writer
//! `scripts/native-shared/vectors/account-signatures.ts`): the joined key's
//! check goes through card 2's JSON face as `joinedKeyHolds` calls it (part
//! `pairing`); a plain identity signature as `verifyAnyIdentitySignature`
//! checks it — through the core's verifier, whose strict DER the web's
//! `derToRawSignatureP256` mirrors (the browser extension may not reach the core).

use std::sync::Arc;

use aregoland_core::crypto;
use aregoland_core::formats::account::{der_to_raw_p256, public_from_jwk, verify_any_identity_signature};
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/account-signatures.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    AppModel::new(cx)
}

#[test]
fn account_signatures_vectors() {
    let doc = vectors();
    let m = model();
    let steps = doc["steps"].as_array().unwrap();
    for s in steps {
        let what = format!("{} {}", s["op"], s.get("spelling").map_or_else(String::new, Value::to_string));
        let got = match s["op"].as_str().unwrap() {
            "joined" => {
                let mut q = json!({ "q": "joinedHolds", "scanner": s["scanner"], "qrTarget": s["target"], "joined": s["joined"] });
                if !s["key"].is_null() {
                    q["key"] = s["key"].clone();
                }
                if let Some(p) = s.get("proof").filter(|p| !p.is_null()) {
                    q["proof"] = p.clone();
                }
                m.query(Card::Account, json!({ "pairing": q })).unwrap()
            }
            "verifyAny" => {
                let key = public_from_jwk(&s["key"]).unwrap();
                json!(verify_any_identity_signature(&key, s["sig"].as_str().unwrap(), s["data"].as_str().unwrap()))
            }
            other => panic!("no op {other}"),
        };
        assert_eq!(got, s["ret"], "{what}");
        assert!(s["error"].is_null(), "{what}");
    }
    // The DER turn of both sides: only the minimal spelling reads.
    let spellings: Vec<&Value> = steps.iter().filter(|s| s["op"] == json!("verifyAny") && s.get("spelling").is_some()).collect();
    for s in spellings.iter().take(6) {
        let hull = s["sig"].as_str().unwrap().strip_prefix("WA1:").unwrap();
        let payload: Value = serde_json::from_slice(&b64url(hull)).unwrap();
        let raw = der_to_raw_p256(&b64url(payload["s"].as_str().unwrap()));
        assert_eq!(raw.is_some(), s["spelling"] == json!("minimal"), "{}", s["spelling"]);
    }
    assert!(steps.len() > 40);
}

fn b64url(s: &str) -> Vec<u8> {
    let mut t: String = s.chars().map(|c| match c { '-' => '+', '_' => '/', c => c }).collect();
    t.push_str(&"=".repeat((4 - s.len() % 4) % 4));
    crypto::b64_decode(&t).unwrap()
}
