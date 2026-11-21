//! Card 10's Nest byte frames (5200d, `core/src/cards/cloud/nest_transport.rs`)
//! against the web app's vectors (nest-byte-frames.json; writer
//! `scripts/native-shared/vectors/nest-byte-frames.ts`, written before
//! `nest-byte-transport.ts` ran on the core). What a holder's reply means and
//! the waits asked, a Nest's answer over the line, the refusals of an asked
//! medium, media offers and offers of a file, which media ids are answered
//! and the reduce chain replay here exactly; the pieces taken (sealed with
//! fresh keys, stored in the stand-in disk) are held byte for byte through
//! the web adapter, their rules asserted in `attack_nest_byte_frames.rs`.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn first_frame(want: &Value) -> Value {
    let f = want["frames"].as_array().and_then(|a| a.first()).and_then(|f| f.as_str()).unwrap_or("");
    match f.split_once(' ') {
        Some((_, m)) => serde_json::from_str(m).unwrap_or(Value::Null),
        None => Value::Null,
    }
}

#[test]
fn nest_byte_frames_vectors() {
    let p = format!("{}/../native/shared/generated/vectors/nest-byte-frames.json", env!("CARGO_MANIFEST_DIR"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let ask = |q: Value| match m.query(Card::Cloud, json!({ "nestTransport": q })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    };
    let arg = |st: &Value, k: &str| -> Value { st.get(k).map(|v| serde_json::from_str(v.as_str().unwrap()).unwrap()).unwrap_or(Value::Null) };
    let text = |st: &Value, k: &str| -> Value { st.get(k).cloned().unwrap_or(json!("null")) };
    let mut n = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        for st in sc["steps"].as_array().unwrap() {
            let want: Value = match st["ret"].as_str() { Some(t) => serde_json::from_str(t).unwrap(), None => st["ret"].clone() };
            match st["op"].as_str().unwrap() {
                "send" => {
                    let size = arg(st, "size").as_f64().unwrap();
                    let f = ask(json!({ "q": "frame", "size": size }));
                    assert_eq!(first_frame(&want)["chunks"], f["chunks"], "{st}");
                    assert_eq!(want["waits"][0], f["replyWaitMs"], "{st}");
                    let reply = arg(st, "reply");
                    let k = reply["k"].as_str().unwrap_or("skip");
                    let r = ask(json!({ "q": "reply", "k": k, "have": reply.get("have").unwrap_or(&Value::Null).to_string(), "win": reply.get("win").unwrap_or(&Value::Null).to_string() }));
                    match r["do"].as_str().unwrap() {
                        "done" => assert_eq!((want["ok"].clone(), want["chunks"].clone()), (json!(true), json!([])), "{st}"),
                        "refused" => assert_eq!((want["ok"].clone(), want["chunks"].clone()), (json!(false), json!([])), "{st}"),
                        _ => {
                            assert_eq!(want["waits"][1], f["ackWaitMs"], "{st}");
                            let sent = want["chunks"].as_array().unwrap().len() as f64;
                            if r["resume"] == json!(false) {
                                assert_eq!(sent, f["chunks"].as_f64().unwrap(), "{st}");
                            } else {
                                assert!(sent < f["chunks"].as_f64().unwrap(), "{st}");
                            }
                        }
                    }
                }
                "line" => {
                    let asked = if st.get("unknown").is_some() { "null".to_string() } else { "\"nest\"".to_string() };
                    let a = ask(json!({ "q": "lineAnswer", "asked": asked, "by": arg(st, "by"), "status": text(st, "status"), "headers": text(st, "headers"), "body": text(st, "body") }));
                    if want.get("throws").is_some() {
                        assert_eq!((a["take"].clone(), a["headers"].clone()), (json!(true), json!(true)), "{st}"); // the platform's Response refused the list
                    } else if want["got"] == "none" {
                        assert_eq!(a["take"], false, "{st}");
                    } else {
                        assert_eq!(a["take"], true, "{st}");
                        assert_eq!(want["got"]["status"], a["status"], "{st}");
                        if a["noBody"] == true || a["body"] == false {
                            assert_eq!(want["got"]["body"], "", "{st}");
                        }
                        if a["headers"] == false {
                            assert_eq!(want["got"]["headers"], json!({}), "{st}");
                        }
                    }
                }
                "mnone" => {
                    let asked: Vec<Value> = arg(st, "asked").as_array().cloned().unwrap_or_default();
                    let mut refused: Vec<Value> = Vec::new();
                    let mut ended = st.get("none").is_some();
                    for by in arg(st, "by").as_array().unwrap() {
                        if ended {
                            break;
                        }
                        if ask(json!({ "q": "refusalCounts", "via": "mnone", "asked": asked.contains(by), "isFrom": false })) == json!(true) {
                            if !refused.contains(by) {
                                refused.push(by.clone());
                            }
                            if ask(json!({ "q": "allRefused", "refused": refused.len(), "of": asked.len() })) == json!(true) {
                                ended = true;
                            }
                        }
                    }
                    if ended {
                        assert_eq!(want["wanted"], Value::Null, "{st}");
                    } else {
                        assert_eq!(want["wanted"]["refused"], Value::Array(refused), "{st}");
                    }
                }
                "moffer" => {
                    let asked: Vec<Value> = arg(st, "asked").as_array().cloned().unwrap_or_default();
                    let by = arg(st, "by");
                    let size = arg(st, "size");
                    let chunks = if st.get("chunks").is_some() { arg(st, "chunks") } else { json!((size.as_f64().unwrap() / 24_000.0).ceil().max(1.0)) };
                    let hash = if st.get("hash").is_some() { arg(st, "hash") } else { json!("ab".repeat(32)) };
                    let t = ask(json!({ "q": "mediaOffer", "wanted": st.get("none").is_none(), "asked": asked.contains(&by), "from": text(st, "from"), "by": by, "size": size.to_string(), "chunks": chunks.to_string(), "hash": hash.to_string() }));
                    match t["do"].as_str().unwrap() {
                        "skip" => assert_eq!(want["incoming"], Value::Null, "{st}"),
                        "windows" => assert_eq!(want["incoming"]["windows"], t["count"], "{st}"),
                        _ => assert_eq!((want["incoming"]["parts"].clone(), want["incoming"]["windows"].clone()), (t["count"].clone(), Value::Null), "{st}"),
                    }
                }
                "offer" => {
                    let mut msg = json!({ "size": 30_000, "chunks": 2, "hash": "ab".repeat(32), "area": "documents" });
                    if let Some(set) = arg(st, "set").as_object() {
                        for (k, v) in set {
                            msg[k] = v.clone();
                        }
                    }
                    let shape = json!({ "q": "offerIn", "size": msg["size"].to_string(), "chunks": msg["chunks"].to_string(), "hash": msg["hash"].to_string(), "area": msg["area"].to_string() });
                    let mut t = ask(shape.clone());
                    if t["do"] == "askPlan" {
                        let mut q = shape.clone();
                        q["hold"] = json!(arg(st, "mode") != "not-this");
                        q["wanted"] = json!(st.get("wanted").is_some());
                        t = ask(q.clone());
                        if t["do"] == "askHave" {
                            q["have"] = json!(st.get("have").is_some());
                            t = ask(q);
                        }
                    }
                    let f = first_frame(&want);
                    match t["do"].as_str().unwrap() {
                        "skip" => assert_eq!(f["k"], "skip", "{st}"),
                        "have" => assert_eq!(f["k"], "have", "{st}"),
                        "windows" => assert_eq!((f["k"].clone(), f["win"].clone()), (json!("need"), json!(40)), "{st}"),
                        "whole" => assert_eq!((f["k"].clone(), want["incoming"]["parts"].clone()), (json!("need"), t["count"].clone()), "{st}"),
                        other => panic!("{other} {st}"),
                    }
                }
                "mreq" => {
                    let kind = ask(json!({ "q": "heldMedia", "id": text(st, "id") }));
                    let answered = !want["frames"].as_array().unwrap().is_empty() || !want["sent"].as_array().unwrap().is_empty();
                    assert_eq!(answered, !kind.is_null(), "{st}");
                    let att = arg(st, "attachment");
                    if kind == "attachment" && att.is_object() {
                        let comma = att["dataUrl"].as_str().unwrap().find(";base64,").map(|i| i as f64).unwrap_or(-1.0);
                        let a = ask(json!({ "q": "attachmentMedia", "found": true, "comma": comma, "mime": att["mime"].to_string() }));
                        if a["ok"] == true {
                            assert_eq!((want["sent"][0]["mime"].clone(), want["sent"][0]["opts"]["gate"].clone()), (a["mime"].clone(), a["gate"].clone()), "{st}");
                        } else {
                            assert_eq!(want["sent"], json!([]), "{st}");
                        }
                    }
                }
                "reduce" => {
                    // No canvas in the writer: every chain stops before `make`, the original stays.
                    let chain = ask(json!({ "q": "reduceChain" }));
                    assert_eq!(chain[0], "consent");
                    assert_eq!((want["freed"].clone(), want["preview"].clone()), (json!(0), json!(false)), "{st}");
                }
                _ => continue,
            }
            n += 1;
        }
    }
    assert_eq!(n, 12 + 12 + 16 + 11 + 11 + 5);
}
