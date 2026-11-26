//! The live line's attachment buffers against the web app's vectors
//! (attach-rx.json, 4931u; writer `scripts/native-shared/vectors/attach-rx.ts`,
//! written from `p2p-manager.ts` before its attachment rules ran on the core,
//! the methods on the real manager with a played clock). Every scenario is
//! replayed operation by operation through card App's part `attachrx` the way
//! the adapter asks it, over buffers kept here as the web keeps them; after
//! each operation the buffers and what was asked, filed and acknowledged
//! must be the web's.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const ROOM: &str = "a1a1a1a1a1a1a1a1a1a1a1a1:c1c1c1c1c1c1c1c1c1c1c1c1";

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/attach-rx.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "attachrx": { "q": q, "a": a.to_string() } })).unwrap()
}

fn parse(v: &Value) -> Value {
    serde_json::from_str(v.as_str().unwrap()).unwrap()
}

/// Whole numbers as integers, so a float of the replay equals the web's.
fn norm(v: &Value) -> Value {
    match v {
        Value::Number(n) => match n.as_f64() {
            Some(f) if f.fract() == 0.0 && f.abs() < 9e15 => json!(f as i64),
            _ => v.clone(),
        },
        Value::Array(a) => Value::Array(a.iter().map(norm).collect()),
        Value::Object(o) => Value::Object(o.iter().map(|(k, v)| (k.clone(), norm(v))).collect()),
        _ => v.clone(),
    }
}

/// The web's buffers: insertion-ordered like a `Map`.
#[derive(Default)]
struct Line {
    bufs: Vec<(String, Map<String, Value>)>,
    log: Vec<Value>,
}

impl Line {
    fn get(&mut self, k: &str) -> Option<&mut Map<String, Value>> {
        self.bufs.iter_mut().find(|(x, _)| x == k).map(|(_, b)| b)
    }
    fn set(&mut self, k: String, b: Map<String, Value>) {
        match self.get(&k) {
            Some(old) => *old = b,
            None => self.bufs.push((k, b)),
        }
    }
    fn sweep(&mut self, m: &AppModel, now: f64) {
        self.bufs.retain(|(_, b)| ask(m, "idle", json!({ "now": now, "lastAt": b["lastAt"] })) != json!(true));
    }
}

fn replay(m: &AppModel, refused: &str, start: f64, ops: &[Value]) -> Vec<Value> {
    let mut clock = start;
    let mut line = Line::default();
    let mut out = Vec::new();
    for o in ops {
        let room = o.get("room").and_then(Value::as_str).unwrap_or(ROOM).to_string();
        let mut ret = Value::Null;
        match o["op"].as_str().unwrap() {
            "start" => {
                let t = o.get("t").cloned().unwrap_or(json!("attachment_start"));
                let first = ask(m, "start", json!({ "t": t, "text": o["text"], "room": room }));
                if first.get("need").is_some() {
                    let head = parse(&first["head"]);
                    line.sweep(m, clock);
                    let key = parse(&first["key"]).as_str().unwrap().to_string();
                    let per_room = line.bufs.iter().filter(|(k, _)| k.starts_with(&format!("{room}|"))).count();
                    line.log.push(json!(["admit", room, head]));
                    let admitted = head["groupId"] != json!(refused);
                    let has = line.get(&key).is_some();
                    let plan = ask(m, "start", json!({ "t": t, "text": o["text"], "room": room, "f": { "perRoom": per_room, "hasKey": has, "admitted": admitted } }));
                    if plan["v"] == json!("open") {
                        assert_eq!(parse(&plan["head"]), head);
                        let mut b = Map::new();
                        let n = head["totalChunks"].as_f64().unwrap() as usize;
                        for f in ["senderDeviceId", "mime", "groupId", "scope", "totalChunks"] {
                            if let Some(v) = head.get(f) {
                                b.insert(f.into(), v.clone());
                            }
                        }
                        b.insert("chunks".into(), json!(vec![""; n]));
                        b.insert("received".into(), json!(0));
                        b.insert("lastAt".into(), json!(clock));
                        if let Some(ob) = head.get("ob").filter(|x| x.as_str().is_some_and(|s| !s.is_empty())) {
                            b.insert("ob".into(), ob.clone());
                        }
                        line.set(key, b);
                        ret = json!("buffer");
                    }
                }
            }
            "chunk" => {
                let shape = ask(m, "chunk", json!({ "text": o["text"], "room": room }));
                if shape["v"] == json!("chunk") {
                    let c = parse(&o["text"]);
                    let key = parse(&shape["key"]).as_str().unwrap().to_string();
                    if line.get(&key).is_none() {
                        line.log.push(json!(["overrun"]));
                    }
                    if let Some(b) = line.get(&key) {
                        let idx = c.get("idx").cloned().unwrap_or(Value::Null);
                        let empty = idx.as_f64().is_some_and(|i| i.fract() == 0.0 && i >= 0.0) && b["chunks"].get(idx.as_f64().unwrap() as usize) == Some(&json!(""));
                        let add = ask(m, "chunkAdd", json!({ "idx": idx, "totalChunks": b["totalChunks"], "empty": empty, "received": b["received"] }));
                        if add["add"] == json!(true) {
                            b["chunks"][idx.as_f64().unwrap() as usize] = c["data"].clone();
                            b.insert("received".into(), add["received"].clone());
                            b.insert("lastAt".into(), json!(clock));
                            if add["complete"] == json!(true) {
                                let b = b.clone();
                                line.bufs.retain(|(k, _)| *k != key);
                                let data: String = b["chunks"].as_array().unwrap().iter().map(|x| x.as_str().unwrap()).collect();
                                let mut info = Map::new();
                                info.insert("senderDeviceId".into(), b["senderDeviceId"].clone());
                                info.insert("attachmentId".into(), c["attachmentId"].clone());
                                info.insert("mime".into(), b["mime"].clone());
                                info.insert("groupId".into(), b["groupId"].clone());
                                if let Some(s) = b.get("scope") {
                                    info.insert("scope".into(), s.clone());
                                }
                                info.insert("dataUrl".into(), json!(data));
                                line.log.push(json!(["file", room, info]));
                                if let Some(ob) = b.get("ob") {
                                    line.log.push(json!(["ack", room, [ob]]));
                                }
                            }
                        }
                    }
                }
            }
            "sweep" => line.sweep(m, clock),
            "tick" => clock += o["ms"].as_f64().unwrap(),
            other => panic!("{other}"),
        }
        let bufs: Vec<Value> = line.bufs.iter().map(|(k, b)| json!([k, b])).collect();
        out.push(json!({ "ret": ret, "log": std::mem::take(&mut line.log), "buffers": bufs }));
    }
    out
}

#[test]
fn every_attachment_step_as_the_web_took_it() {
    let doc = vectors();
    let m = model();
    let refused = doc["refusedGroup"].as_str().unwrap().to_string();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 50);
    for s in steps {
        let name = s["name"].as_str().unwrap();
        // The data with a lone surrogate cannot be read by serde; its step is held apart below.
        let Ok(ops) = serde_json::from_str::<Value>(s["ops"].as_str().unwrap()) else {
            assert!(name.contains("lone surrogate"), "{name}");
            continue;
        };
        let Ok(web) = serde_json::from_str::<Value>(s["after"].as_str().unwrap()) else {
            assert!(name.contains("lone surrogate"), "{name}");
            continue;
        };
        let got = replay(&m, &refused, s["start"].as_f64().unwrap(), ops.as_array().unwrap());
        assert_eq!(norm(&Value::Array(got)), norm(&web), "{name}");
    }
}

#[test]
fn a_lone_surrogate_travels_as_its_unit() {
    let m = model();
    // A sender with a lone surrogate is a wire id; its key and head keep the unit.
    let text = r#"{"_t":"attachment_start","attachmentId":"att-0123456789abcdef0123","senderDeviceId":"dev-\ud800","groupId":"g1","mime":"image/jpeg","totalChunks":3}"#;
    let first = ask(&m, "start", json!({ "t": "attachment_start", "text": text, "room": ROOM }));
    assert!(first["head"].as_str().unwrap().contains("\\ud800"), "{first}");
    let chunk = r#"{"_t":"attachment_chunk","attachmentId":"att-0123456789abcdef0123","idx":0,"data":"x\udc00"}"#;
    assert_eq!(ask(&m, "chunk", json!({ "text": chunk, "room": ROOM }))["v"], json!("chunk"));
}
