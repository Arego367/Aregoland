//! Card 10's Nest upload flow (5200f, `core/src/cards/cloud/nest_upload.rs`)
//! against the web app's vectors (nest-upload-flow.json; writer
//! `scripts/native-shared/vectors/nest-upload-flow.ts`, written before
//! `nest-piece-client.ts` ran on the core). The way in (rest and keys), the
//! open's answer, the finish and its verify poll, the pieces' answers, a
//! request that threw, the held proof's way and the metas' form replay here
//! exactly from the scripted answers; the seals and the HMACs (fresh keys)
//! are held byte for byte through the web adapter, the rules asserted in
//! `attack_nest_upload_flow.rs`.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

#[test]
fn nest_upload_flow_vectors() {
    let p = format!("{}/../native/shared/generated/vectors/nest-upload-flow.json", env!("CARGO_MANIFEST_DIR"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let ask = |q: Value| match m.query(Card::Cloud, json!({ "nestUpload": q })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    };
    let ok = |s: f64| (200.0..300.0).contains(&s);
    let mut n = 0;
    for u in doc["uploads"].as_array().unwrap() {
        let want: Value = serde_json::from_str(u["outcome"].as_str().unwrap()).unwrap();
        // 0. the way in.
        let rest = match &u["health"] {
            Value::Null => "yes",
            h if h["status"] == 200 && h["body"].is_object() => if h["body"]["rest"] == 1 { "yes" } else { "no" },
            _ => "unknown",
        };
        let id = u["job"].get("uploadId").cloned().unwrap_or(Value::Null);
        let gate = ask(json!({ "q": "restGate", "rest": rest, "keys": u["noKeys"] != true, "uploadId": id.to_string() }));
        if !gate.is_null() {
            assert_eq!(gate, want, "{}", u["name"]);
            n += 1;
            continue;
        }
        let mut answers: Vec<Value> = u["answers"].as_array().unwrap().clone();
        let mut next = || if answers.is_empty() { json!({ "status": 599 }) } else { answers.remove(0) };
        // 1. a resumed id is asked first; then the open.
        if !id.is_null() {
            let a = next();
            let keep = ok(a["status"].as_f64().unwrap()) && ask(json!({ "q": "resumeKeep", "st": a["body"].to_string(), "body": a["body"].to_string(), "addr": "$ADDR" })) == true;
            assert!(!keep || a["body"]["state"] == "open", "{}", u["name"]);
            if keep {
                continue;
            }
        }
        let a = next();
        let status = a["status"].as_f64().unwrap();
        let opened = ask(json!({ "q": "openAnswer", "status": status, "ok": ok(status), "body": a.get("body").unwrap_or(&Value::Null).to_string() }));
        match opened["do"].as_str().unwrap() {
            "end" => { assert_eq!(opened["outcome"], want, "{}", u["name"]); n += 1; continue; }
            "full" => { assert_eq!(want["kind"], "full", "{}", u["name"]); n += 1; continue; }
            "done" => { assert_eq!((want["kind"].clone(), want["uploadId"].clone()), (json!("ok"), Value::Null), "{}", u["name"]); n += 1; continue; }
            _ => {}
        }
        if !a["body"].is_object() {
            assert_eq!(ask(json!({ "q": "unreadable" })), want, "{}", u["name"]);
            n += 1;
            continue;
        }
        // 2. the pieces: every piece answered by the next answer (none held in these cases).
        let pieces = a["body"]["pieces"].as_f64().unwrap();
        let sealed_pieces = if u["size"] == 10 { 3.0 } else { 1.0 };
        let mut stopped = None;
        for i in 0..(sealed_pieces as usize) {
            if !u["pauseAt"].is_null() && u["pauseAt"].as_u64().unwrap() as usize == i && u["name"].as_str().unwrap().contains("piece") {
                stopped = Some(ask(json!({ "q": "paused", "uploadId": "\"up-1\"" })));
                break;
            }
            let p = next();
            if p.is_string() {
                stopped = Some(Value::Null); // threw: the platform retries, then the catch
                break;
            }
            let s = p["status"].as_f64().unwrap();
            let r = ask(json!({ "q": "pieceAnswer", "status": s, "ok": ok(s), "id": "\"up-1\"" }));
            if r["do"] == "end" { stopped = Some(r["outcome"].clone()); break; }
            if r["do"] == "full" { stopped = Some(json!({ "kind": "full" })); break; }
        }
        if let Some(s) = stopped {
            if s["kind"] == "full" { assert_eq!(want["kind"], "full", "{}", u["name"]); } else if !s.is_null() { assert_eq!(s, want, "{}", u["name"]); }
            n += 1;
            continue;
        }
        let end = ask(json!({ "q": "sealEnd", "ctHash": true, "n": sealed_pieces, "pieces": pieces.to_string() }));
        if !end.is_null() {
            assert_eq!(end, want, "{}", u["name"]);
            n += 1;
            continue;
        }
        // 3. the finish and the poll.
        let f = next();
        let s = f["status"].as_f64().unwrap();
        let fin = ask(json!({ "q": "finishAnswer", "status": s, "ok": ok(s), "body": f.get("body").unwrap_or(&Value::Null).to_string(), "addr": "$ADDR", "ctHash": "$CT", "uploadId": "\"up-1\"" }));
        let got = match fin["do"].as_str().unwrap() {
            "poll" if !u["pauseAt"].is_null() => ask(json!({ "q": "paused", "uploadId": "\"up-1\"" })),
            "poll" => loop {
                let v = next();
                let s = v["status"].as_f64().unwrap();
                let r = ask(json!({ "q": "verifyAnswer", "status": s, "ok": ok(s), "body": v.get("body").unwrap_or(&Value::Null).to_string(), "uploadId": "\"up-1\"", "ctHash": "\"$CT\"" }));
                match r["do"].as_str().unwrap() {
                    "continue" => continue,
                    "full" => break json!({ "kind": "full" }),
                    _ => break r["outcome"].clone(),
                }
            },
            "full" => json!({ "kind": "full" }),
            _ => fin["outcome"].clone(),
        };
        if got["kind"] == "full" { assert_eq!(want["kind"], "full", "{}", u["name"]); } else { assert_eq!(got, want, "{}", u["name"]); }
        n += 1;
    }
    for h in doc["held"].as_array().unwrap() {
        let kind = h["kind"].as_str().unwrap();
        let way = ask(json!({ "q": "heldWay", "ctHash": !kind.starts_with("legacy"), "rest": kind != "legacyNoRest" }));
        assert_eq!(h["calls"][0].as_str().unwrap().split(' ').next().unwrap(), way.as_str().unwrap(), "{kind}");
        if way == "v2" {
            let body = match kind { "notHeld" => json!({ "held": false, "proof": "p" }), "noProof" => json!({ "held": true, "proof": 5 }), _ => json!({ "held": true, "proof": "p" }) };
            let go = ask(json!({ "q": "heldV2", "ok": kind != "notOk", "body": body.to_string() }));
            if go == false {
                assert_eq!(h["ret"], false, "{kind}");
            }
        }
        n += 1;
    }
    let hash = "ab".repeat(32);
    for (kind, meta) in [("right", json!({ "hash": hash, "ctHash": "ee".repeat(32) })), ("upper hash", json!({ "hash": hash.to_uppercase(), "ctHash": "ee".repeat(32) })), ("short ctHash", json!({ "hash": hash, "ctHash": "ee" })), ("no ctHash", json!({ "hash": hash })), ("not an object", json!(5))] {
        let want = doc["metas"].as_array().unwrap().iter().find(|x| x["kind"] == kind).unwrap();
        assert_eq!(ask(json!({ "q": "metaOk", "m": meta.to_string() })), json!(want["ret"] != "null"), "{kind}");
        n += 1;
    }
    assert!(n >= 40, "{n}");
}
