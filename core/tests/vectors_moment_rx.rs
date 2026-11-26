//! The live line's moment buffers against the web app's vectors
//! (moment-rx.json, 4931i; writer `scripts/native-shared/vectors/moment-rx.ts`,
//! written from `p2p-manager.ts` before its moment rules ran on the core, the
//! methods on the real manager with a played clock). Replayed through card
//! App's part `momentrx` as the adapter asks it: every single head on a fresh
//! line (opened with its kind, size, small form and receipt id, held with its
//! cause, or none), the chunk runs (what was kept, the progress reports, the
//! moment filed with its medium's field), where a broken transfer resumes and
//! the idle rule.

use std::collections::BTreeSet;
use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const ROOM: &str = "a1a1a1a1a1a1a1a1a1a1a1a1:c1c1c1c1c1c1c1c1c1c1c1c1";

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/moment-rx.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "momentrx": { "q": q, "a": a.to_string() } })).unwrap()
}

fn parse(v: &Value) -> Value {
    serde_json::from_str(v.as_str().unwrap()).unwrap()
}

/// `momentHeadBytes` (the moment reader's), as the adapter hands it in.
fn head_bytes(total: f64, media: &Value) -> f64 {
    let upper = (total * 14_000.0 * 3.0 / 4.0).ceil();
    let lower = (((total - 1.0) * 14_000.0 * 3.0 / 4.0).floor() - 1_024.0).max(0.0);
    match media.as_f64() {
        Some(b) if b.fract() == 0.0 && b >= lower && b <= upper => b,
        _ => upper,
    }
}

/// One head on a fresh line through the adapter's question loop.
fn open(m: &AppModel, t: &str, text: &str, verdict: Option<&str>) -> Value {
    let mut f = serde_json::Map::new();
    loop {
        let p = ask(m, "start", json!({ "t": t, "text": text, "room": ROOM, "hasAdmit": verdict.is_some(), "f": f }));
        if p.get("v").is_some() {
            return p;
        }
        for n in p["need"].as_array().unwrap() {
            match n.as_str().unwrap() {
                "bytes" => {
                    f.insert("bytes".into(), json!(head_bytes(p["totalChunks"].as_f64().unwrap(), &p["mediaBytes"])));
                }
                "verdict" => {
                    f.insert("verdict".into(), json!(verdict.unwrap()));
                }
                "room" => {
                    f.insert("perRoom".into(), json!(0));
                    f.insert("hasKey".into(), json!(false));
                    f.insert("before".into(), Value::Null);
                }
                other => panic!("{other}"),
            }
        }
    }
}

#[test]
fn every_moment_step_as_the_web_took_it() {
    let doc = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 50);
    let mut seen = BTreeSet::new();
    let key = format!("{ROOM}|mo1");
    for s in steps {
        let name = s["name"].as_str().unwrap().to_string();
        let state = parse(&s["state"]);
        let log = parse(&s["log"]);
        if let Some(rest) = name.strip_prefix("head: ").or_else(|| name.split_once(": ").filter(|_| name.starts_with("admit ") && !name.contains("then")).map(|x| x.1)) {
            seen.insert("head");
            let _ = rest;
            let verdict = name.strip_prefix("admit ").map(|x| x.split(':').next().unwrap());
            // The writer's heads, rebuilt from the vectors' own fields is not possible; the
            // web state tells what came of each: a buffer, a held entry, or nothing.
            let buffers = state["buffers"].as_array().unwrap();
            let held = state["held"].as_array().unwrap();
            if let Some(b) = buffers.first() {
                let b = &b[1];
                let text = json!({ "_t": "moment_start", "momentId": "mo1", "moment": b["moment"], "totalChunks": b["totalChunks"], "mediaKind": b["mediaKind"], "mediaBytes": b.get("mediaBytes"), "mediaForm": if b.get("small").is_some() { json!("small") } else { Value::Null }, "originalBytes": b.get("small").map(|x| x["originalBytes"].clone()), "_ob": b.get("ob") }).to_string();
                let p = open(&m, "moment_start", &text, verdict);
                assert_eq!(p["v"], json!("open"), "{name}");
                assert_eq!(p["kind"], b["mediaKind"], "{name}");
                assert_eq!(p["small"].is_null(), b.get("small").is_none(), "{name}: the small form");
                assert_eq!(p["mediaBytes"].as_f64(), b.get("mediaBytes").and_then(Value::as_f64), "{name}");
                assert_eq!(state["timer"], json!(true), "{name}: the sweep runs");
            } else if let Some(h) = held.first() {
                let h = &h[1];
                let text = json!({ "_t": "moment_start", "momentId": "mo1", "totalChunks": 3, "mediaKind": h["kind"], "mediaBytes": 20000, "sendId": h.get("sendId") }).to_string();
                let p = open(&m, "moment_start", &text, verdict);
                assert_eq!(p["v"], json!("hold"), "{name}");
                assert_eq!(parse(&p["held"]), h.clone(), "{name}: the held entry");
            } else {
                assert!(log.as_array().unwrap().iter().all(|e| e[0] != "admit"), "{name}: a head that is none is never decided");
            }
        } else if name.starts_with("chunks: ") {
            seen.insert("chunks");
            // The chunks kept are those the core takes, in the recorded run.
            for b in state["buffers"].as_array().unwrap() {
                let total = b[1]["totalChunks"].as_f64().unwrap();
                let kept: Vec<f64> = b[1]["chunks"].as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect();
                for (i, idx) in kept.iter().enumerate() {
                    let add = ask(&m, "chunkAdd", json!({ "idx": idx, "totalChunks": total, "has": false, "received": i, "small": b[1].get("small").is_some() }));
                    assert_eq!(add["add"], json!(true), "{name}: chunk {idx}");
                }
                assert_eq!(b[1]["received"].as_f64().unwrap() as usize, kept.len(), "{name}");
            }
            for e in log.as_array().unwrap() {
                if e[0] == "progress" {
                    let (got, total) = (e[2].as_f64().unwrap(), e[3].as_f64().unwrap());
                    let add = ask(&m, "chunkAdd", json!({ "idx": 0, "totalChunks": total, "has": false, "received": got - 1.0, "small": false }));
                    assert_eq!(add["progress"], json!(true), "{name}: a report at {got}");
                }
                if e[0] == "post" {
                    let field = e[2].as_object().unwrap().keys().next().unwrap().clone();
                    let small = !e[3].is_null();
                    let kind = if small { e[3]["kind"].clone() } else { json!(field) };
                    assert_eq!(ask(&m, "postField", json!({ "small": small, "kind": kind })), json!(field), "{name}");
                }
            }
            if name == "chunks: progress per whole percent" {
                assert_eq!(log.as_array().unwrap().iter().filter(|e| e[0] == "progress").count(), 100);
            }
            if name == "chunks: too long" {
                assert_eq!(state["buffers"], json!([]), "{name}: the buffer is dropped");
                let text = json!({ "_t": "moment_chunk", "momentId": "mo1", "idx": 0, "data": "A".repeat(14_001) }).to_string();
                assert_eq!(ask(&m, "chunk", json!({ "text": text, "room": ROOM }))["tooLong"], json!(true));
            }
        } else if name.starts_with("resume: ") {
            seen.insert("resume");
            let from = parse(&s["ret"]);
            match state["buffers"].as_array().unwrap().first() {
                None => assert_eq!(from, json!(0)),
                Some(b) => {
                    let b = &b[1];
                    let r = ask(&m, "resumeFrom", json!({ "small": b.get("small").is_some(), "hasBytes": b.get("mediaBytes").is_some(), "totalChunks": b["totalChunks"], "have": b["chunks"] }));
                    assert_eq!(r.as_f64(), from.as_f64(), "{name}");
                }
            }
        } else if name.starts_with("sweep") {
            seen.insert("sweep");
            assert_eq!(ask(&m, "idle", json!({ "now": 300_001, "lastAt": 0 })), json!(true));
            assert_eq!(ask(&m, "idle", json!({ "now": 300_000, "lastAt": 0 })), json!(false));
            let mid: Value = serde_json::from_str(parse(&s["ret"]).as_str().unwrap()).unwrap();
            assert_eq!(mid["buffers"].as_array().unwrap().len(), 2, "{name}: neither idle 5 minutes yet");
            assert_eq!(state["buffers"], json!([]), "{name}");
        }
        let _ = &key;
    }
    assert_eq!(seen.len(), 4, "{seen:?}");
}
