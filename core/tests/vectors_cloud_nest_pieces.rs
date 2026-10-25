//! The Nest pieces' rules against the web app's vectors
//! (cloud-nest-pieces.json, 3835l card 10; writer
//! `scripts/native-shared/vectors/cloud-nest-pieces.ts`, written before the
//! web ran them on the core). The uploads were whole flows against a
//! stand-in Nest: here the core's reading of each answer — the upload state
//! with its `have` bitmap, the „voll" numbers — must explain the pieces the
//! web sent and the outcome it reported. The held proof, the windows, the
//! handover and the recovery rules compare answer by answer.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::formats::nest;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/cloud-nest-pieces.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::default());
    (AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) }), store)
}

fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::Cloud, json!({ "nestPieces": q })).unwrap()
}

fn text(v: &Value) -> Value {
    v.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null)
}

#[test]
fn every_pieces_rule_as_the_web_did_it() {
    let v = vectors();
    let (m, store) = model();
    let mat = nest::derive_material(v["material"]["eudiHash"].as_str().unwrap(), v["material"]["accountSecret"].as_str().unwrap()).unwrap();

    for u in v["uploads"].as_array().unwrap() {
        let name = u["name"].as_str().unwrap();
        let outcome = text(&u["outcome"]);
        let calls: Vec<Value> = u["calls"].as_array().unwrap().iter().map(text).collect();
        let answers = u["answers"].as_array().unwrap();
        // The pieces the web sent are exactly the ones the core's state says are missing.
        let opened = answers.iter().position(|a| a["body"]["id"].is_string() && a["body"]["state"] == "open");
        if let Some(i) = opened {
            let st = text(&ask(&m, json!({ "q": "parseState", "body": answers[i]["body"].to_string() })));
            let pieces = st["pieces"].as_f64().unwrap() as usize;
            let have = aregoland_core::crypto::b64_decode(st["have"].as_str().unwrap()).unwrap();
            let missing: Vec<usize> = (0..pieces).filter(|n| have.get(n >> 3).copied().unwrap_or(0) & (1 << (n & 7)) == 0).collect();
            let sent: Vec<usize> = calls.iter().filter(|c| c["method"] == "PUT").filter_map(|c| c["url"].as_str().unwrap().rsplit('/').next().unwrap().parse().ok()).collect();
            // The web stops at the first piece the Nest refuses.
            assert_eq!(sent, missing[..sent.len()].to_vec(), "{name}: pieces sent");
            if outcome["kind"] == "ok" {
                assert_eq!(sent, missing, "{name}: every missing piece went");
            }
        }
        // „voll": the core's numbers are the web's.
        if outcome["kind"] == "full" {
            let last = answers.iter().rev().find(|a| a["status"] == 507).unwrap();
            let info = text(&ask(&m, json!({ "q": "fullInfo", "body": last["body"].to_string() })));
            assert_eq!(info, outcome["info"], "{name}: full info");
        }
        // A state the core does not take is no upload (the web stopped there).
        if name == "state without numbers" {
            assert!(ask(&m, json!({ "q": "parseState", "body": answers[0]["body"].to_string() })).is_null());
        }
    }

    for h in v["held"].as_array().unwrap() {
        let kind = h["kind"].as_str().unwrap();
        let hash = h["hash"].as_str().unwrap();
        let call = text(&h["calls"][0]);
        let nonce = call["url"].as_str().unwrap().split("n=").nth(1).unwrap().to_string();
        let proof = nest::held_proof(&mat.auth_token, hash, &nonce);
        let body = match kind {
            "right" => Some(json!({ "held": true, "proof": proof })),
            "wrong" => Some(json!({ "held": true, "proof": format!("{}{}", if proof.starts_with('0') { '1' } else { '0' }, &proof[1..]) })),
            "upper" => Some(json!({ "held": true, "proof": proof.to_uppercase() })),
            "notHeld" => Some(json!({ "held": false, "proof": proof })),
            _ => None,
        };
        let got = match body {
            Some(b) => ask(&m, json!({ "q": "heldAnswer", "token": mat.auth_token.as_str(), "hash": hash, "nonce": nonce, "body": b.to_string() })),
            None => json!(false),
        };
        assert_eq!(got, h["ret"], "held {kind}");
        assert_eq!(nonce.len(), 32, "held {kind}: the nonce is 16 bytes in hex");
    }

    for b in v["bitmaps"].as_array().unwrap() {
        assert_eq!(ask(&m, json!({ "q": "windowBitmap", "wins": b["wins"], "windows": b["windows"] })), b["ret"], "bitmap {b}");
    }
    for b in v["fromBitmaps"].as_array().unwrap() {
        assert_eq!(ask(&m, json!({ "q": "windowsFromBitmap", "b64": b["b64"], "windows": b["windows"] })), b["ret"], "from bitmap {b}");
    }
    let sw = &v["sweep"];
    let rows: Vec<Value> = sw["rows"].as_array().unwrap().iter().map(|r| json!([format!("{}:{}", r[0].as_str().unwrap(), r[1]), r[0], r[2]])).collect();
    let stale = ask(&m, json!({ "q": "staleWindows", "rows": rows, "now": sw["now"] }));
    for (h, kept) in sw["after"].as_object().unwrap() {
        let mut left: Vec<u64> = sw["rows"].as_array().unwrap().iter().filter(|r| r[0] == *h).filter(|r| !stale.as_array().unwrap().contains(&json!(format!("{}:{}", h, r[1])))).map(|r| r[1].as_u64().unwrap()).collect();
        left.sort();
        assert_eq!(json!(left), *kept, "sweep {h}");
    }

    for s in v["stamps"].as_array().unwrap() {
        let mut q = json!({ "q": "handoverStamp", "own": s["own"], "now": s["now"], "ownRemoval": s["ownRemoval"] });
        if !s["nestRotatedAt"].is_null() {
            q["nestRotatedAt"] = s["nestRotatedAt"].clone();
        }
        assert_eq!(ask(&m, q), s["ret"], "stamp {s}");
    }
    for r in v["refusals"].as_array().unwrap() {
        assert_eq!(ask(&m, json!({ "q": "refusalKey", "result": r["result"] })), r["ret"], "refusal {r}");
    }
    for s in v["signed"].as_array().unwrap() {
        assert_eq!(ask(&m, json!({ "q": "signedData", "nestId": s["nestId"], "issuer": s["issuer"], "rotatedAt": s["rotatedAt"], "sealed": s["sealed"] })), s["ret"], "the Nest's signed string {s}");
    }

    for mo in v["memo"].as_array().unwrap() {
        match mo["raw"].as_str() {
            Some(t) => store.put(&keys::AREGOLAND_EUDI_RECOVERY_DEPOSITED, t.as_bytes()).unwrap(),
            None => store.remove(&keys::AREGOLAND_EUDI_RECOVERY_DEPOSITED).unwrap(),
        }
        let got = ask(&m, json!({ "q": "depositState" }));
        assert_eq!(text(&got), text(&mo["ret"]), "memo {}", mo["raw"]);
    }
    for va in v["vaults"].as_array().unwrap() {
        let want = text(&va["ret"]);
        let created = want["created_at"].as_str().unwrap_or("2026-10-21T12:00:00.000Z");
        let got = ask(&m, json!({ "q": "vault", "main": true, "eudiHash": va["eudiHash"], "secret": va["secret"], "child": false, "createdAt": created, "identities": "[]" }));
        assert_eq!(text(&got), want, "vault {va}");
    }
    for h in v["health"].as_array().unwrap() {
        let answers: Vec<Value> = h["answers"].as_array().unwrap().iter().map(|a| json!([a[0], if a[1].is_null() { Value::Null } else { json!(a[1].to_string()) }])).collect();
        let got = ask(&m, json!({ "q": "health", "recoveryId": "rid-1", "answers": answers }));
        assert_eq!(got, text(&h["ret"]), "health {}", h["answers"]);
    }
}
