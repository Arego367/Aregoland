//! Card 10's Nest recovery flow (5200h, `core/src/cards/cloud/nest_recovery.rs`)
//! against the web app's vectors (nest-recovery-flow.json; writer
//! `scripts/native-shared/vectors/nest-recovery-flow.ts`, written before
//! `nest-recovery.ts` ran on the core). The deposits' sorting and memo, the
//! drops, the health's order, the refresh, the renewed proof and the
//! recovery's mapping replay here; the fingerprints and the vault's seal
//! (fresh keys) are held byte for byte through the web adapter, the rules
//! asserted in `attack_nest_recovery_flow.rs`.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

#[test]
fn nest_recovery_flow_vectors() {
    let p = format!("{}/../native/shared/generated/vectors/nest-recovery-flow.json", env!("CARGO_MANIFEST_DIR"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let ask = |q: Value| match m.query(Card::Cloud, json!({ "nestRecovery": q })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    };
    let mut n = 0;
    for d in doc["deposits"].as_array().unwrap() {
        let r = &d["ret"];
        if d["calls"].as_array().unwrap().is_empty() {
            let urls = r["failed"].as_array().unwrap().len();
            assert_eq!(ask(json!({ "q": "depositEmpty", "vault": d["name"] != "no vault (no secret)", "urls": urls })), true, "{d}");
        } else {
            let mut answers: Vec<(String, &str)> = Vec::new();
            for (k, what) in [("stored", "ok"), ("conflicts", "other_proof"), ("failed", "failed")] {
                for u in r[k].as_array().unwrap() {
                    answers.push((u.as_str().unwrap().to_string(), what));
                }
            }
            answers.sort();
            let a: Vec<Value> = answers.iter().map(|(u, w)| json!([u, w])).collect();
            let got = ask(json!({ "q": "depositSort", "answers": Value::Array(a).to_string() }));
            assert_eq!((got["ok"].clone(), got["stored"].clone(), got["failed"].clone(), got["conflicts"].clone()), (r["ok"].clone(), r["stored"].clone(), r["failed"].clone(), r["conflicts"].clone()), "{d}");
            assert_eq!(got["save"], json!(!d["memo"].is_null()), "{d}");
        }
        n += 1;
    }
    for d in doc["drops"].as_array().unwrap() {
        let done = ask(json!({ "q": "dropDone", "failed": d["ret"]["failed"].as_array().unwrap().len() }));
        assert_eq!(done, d["ret"]["ok"], "{d}");
        assert_eq!(d["memo"].is_null(), done == true, "{d}");
        n += 1;
    }
    for h in doc["health"].as_array().unwrap() {
        let want = h["ret"]["health"].as_str().unwrap();
        let (state, current, urls) = match h["name"].as_str().unwrap() {
            "no memo" => (false, None, None),
            "secret rotated" | "proof changed" | "no proof here" => (true, Some(false), None),
            "no Nest entered" => (true, Some(true), Some(0)),
            _ => (true, Some(true), Some(2)),
        };
        let mut q = json!({ "q": "healthPre", "state": state });
        if let Some(c) = current { q["current"] = json!(c); }
        if let Some(u) = urls { q["urls"] = json!(u); }
        let pre = ask(q);
        match pre.as_str().unwrap() {
            "ask" => assert!(!h["calls"].as_array().unwrap().is_empty(), "{h}"),
            p => assert_eq!(p, want, "{h}"),
        }
        n += 1;
    }
    for r in doc["refresh"].as_array().unwrap() {
        let (state, proof, current) = match r["name"].as_str().unwrap() {
            "no memo" => (false, true, None),
            "current" => (true, true, Some(true)),
            "stale" => (true, true, Some(false)),
            _ => (true, false, None),
        };
        let mut q = json!({ "q": "refreshDue", "state": state, "proof": proof });
        if let Some(c) = current { q["current"] = json!(c); }
        let due = ask(q);
        assert_eq!(due == "deposit", !r["calls"].as_array().unwrap().is_empty(), "{r}");
        n += 1;
    }
    for r in doc["renew"].as_array().unwrap() {
        assert_eq!(ask(json!({ "q": "renewKeep", "ok": r["ok"] })), r["proofKeptIsNew"], "{r}");
        n += 1;
    }
    for r in doc["recover"].as_array().unwrap() {
        let name = r["name"].as_str().unwrap();
        let base = ask(json!({ "q": "recoverBase", "url": r["url"] }));
        let want = r["ret"]["status"].as_str().unwrap();
        if base.is_null() {
            assert_eq!((want, r["calls"].as_array().unwrap().len()), ("unreachable", 0), "{name}");
        } else {
            let status = match name { "404" => 404, "401" => 401, "500" => 500, _ => 200 };
            let a = ask(json!({ "q": "recoverAnswer", "status": status, "ok": status == 200 }));
            let got = match (a.as_str().unwrap(), name) {
                (s, _) if s != "read" => s.to_string(),
                (_, "throws") | (_, "no JSON") => "unreachable".to_string(),
                _ => {
                    let payload = match name {
                        "JSON null" => Value::Null,
                        "no sealed" => json!({ "storedAt": "x" }),
                        "sealed empty" => json!({ "sealed": "" }),
                        "sealed no text" => json!({ "sealed": 5 }),
                        _ => json!({ "sealed": "S" }),
                    };
                    let f = ask(json!({ "q": "recoverPayload", "payload": payload.to_string() }));
                    if let Some(s) = f.get("status") {
                        s.as_str().unwrap().to_string()
                    } else {
                        let stored = if name == "right" { json!("2026-11-01T00:00:00Z") } else { json!(5) };
                        let o = ask(json!({ "q": "recoverOpened", "opened": name != "another proof's vault", "storedAt": stored.to_string() }));
                        if o["status"] == "ok" { assert_eq!(o["storedAt"], r["ret"]["storedAt"], "{name}"); }
                        o["status"].as_str().unwrap().to_string()
                    }
                }
            };
            assert_eq!(got, want, "{name}");
        }
        n += 1;
    }
    assert_eq!(n, 5 + 3 + 8 + 4 + 2 + 14);
}
