//! The live line's file transfer rules against the web app's vectors
//! (file-rx.json, 4931v; writer `scripts/native-shared/vectors/file-rx.ts`,
//! written from `p2p-manager.ts` before its file rules ran on the core, the
//! frames through the real manager's `handleFrame` with the chunk store in
//! memory). Every scenario is replayed frame by frame through card App's part
//! `filerx` the way the adapter asks it: the buffered files are kept here as
//! the web keeps them and must match the web's after every frame, with the
//! messages they became and their receipts; the refused files and their cap
//! likewise; for the receiver's answers and the streaming way, what the core
//! decides must be what the web did (the resume point given or not, the head
//! opened or not, the reply sent character for character, the chunk taken,
//! the message a streamed file became).

use std::collections::BTreeMap;
use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

/// `WIRE_CHUNK_RAW` of the chunk store (14,000 base64 characters).
const WIRE_CHUNK_RAW: f64 = 10_500.0;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/file-rx.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "filerx": { "q": q, "a": a.to_string() } })).unwrap()
}

fn parse(v: &Value) -> Value {
    serde_json::from_str(v.as_str().unwrap()).unwrap()
}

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

#[derive(Clone)]
struct Buf {
    head: Value,
    total: usize,
    chunks: BTreeMap<usize, Value>,
    received: f64,
}

/// `chunks[idx]` of an array of `len`: a whole number in range or its text.
fn slot(idx: &Value, len: usize) -> Option<usize> {
    let i = match idx {
        Value::Number(n) => n.as_f64().filter(|f| f.fract() == 0.0 && *f >= 0.0)? as usize,
        Value::String(s) => s.parse::<usize>().ok().filter(|i| i.to_string() == *s)?,
        _ => return None,
    };
    (i < len).then_some(i)
}

/// The buffers as the web recorded them: none until the map was made.
/// The adapter's arguments: a field the frame lacks is left out (`JSON.stringify` drops `undefined`).
fn present(pairs: &[(&str, Option<&Value>)], rest: Value) -> Value {
    let mut o = rest.as_object().unwrap().clone();
    for (k, v) in pairs {
        if let Some(v) = v {
            o.insert(k.to_string(), (*v).clone());
        }
    }
    Value::Object(o)
}

fn bufs_view(b: &BTreeMap<String, Buf>, order: &[String], made: bool) -> Value {
    if !made {
        return Value::Null;
    }
    json!(order.iter().filter_map(|k| b.get(k).map(|x| json!([k, x.chunks.iter().map(|(i, d)| json!([i, d])).collect::<Vec<_>>(), x.received, x.total]))).collect::<Vec<_>>())
}

fn web_view(v: &Value) -> Value {
    match v {
        Value::Null => Value::Null,
        Value::Array(l) => json!(l.iter().map(|e| json!([e[0], e[1]["chunks"], e[1]["received"], e[1]["length"]])).collect::<Vec<_>>()),
        _ => panic!(),
    }
}

#[test]
fn every_file_step_as_the_web_took_it() {
    let doc = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let pair = doc["room"].as_str().unwrap().to_string();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 60);
    let mut seen = std::collections::BTreeSet::new();
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let ops = parse(&s["ops"]);
        let after = parse(&s["after"]);
        let (mut files, mut groups) = (BTreeMap::<String, Buf>::new(), BTreeMap::<String, Buf>::new());
        let (mut forder, mut gorder): (Vec<String>, Vec<String>) = (vec![], vec![]);
        let (mut fmade, mut gmade) = (false, false);
        let mut waiters = std::collections::BTreeSet::new();
        let mut refused: Vec<String> = vec![];
        let mut streaming_before = json!([]);
        for (o, w) in ops.as_array().unwrap().iter().zip(after.as_array().unwrap()) {
            let log = w["log"].as_array().unwrap();
            let kinds: Vec<&str> = log.iter().map(|e| e[0].as_str().unwrap()).collect();
            if let Some(id) = o.get("wait") {
                waiters.insert(format!("{pair}|{}", id.as_str().unwrap()));
                continue;
            }
            if o.get("timer").is_some() {
                continue;
            }
            if let Some(id) = o.get("refused") {
                let key = format!("{pair}|{}", id.as_str().unwrap());
                assert_eq!(w["ret"].is_null(), !refused.contains(&key), "{name}: refused {key}");
                continue;
            }
            let room = o.get("room").and_then(Value::as_str).unwrap_or(&pair).to_string();
            let text = match &o["frame"] {
                Value::String(t) => t.clone(),
                f => f.to_string(),
            };
            let frame: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
            let mut plan = ask(&m, "frame", json!({ "text": text, "room": room }));
            let asked_key = plan.get("key").cloned();
            if plan.get("need").is_some() {
                let key = parse(&plan["key"]);
                let streaming = streaming_before.as_array().unwrap().iter().any(|e| e[0] == key);
                plan = ask(&m, "frame", json!({ "text": text, "room": room, "f": { "streaming": streaming } }));
            }
            let key = plan.get("key").or(asked_key.as_ref()).map(|k| parse(k).as_str().unwrap().to_string()).unwrap_or_default();
            let v = plan["v"].as_str().unwrap();
            seen.insert(v.to_string());
            match v {
                "none" => assert!(log.is_empty(), "{name}: a frame that is none did something: {log:?}"),
                "refused" => {
                    let id = parse(&plan["chunkId"]).as_str().unwrap().to_string();
                    let k = format!("{room}|{id}");
                    if !refused.contains(&k) {
                        if ask(&m, "refuse", json!({ "size": refused.len(), "has": false }))["evictOldest"] == json!(true) {
                            refused.remove(0);
                        }
                        refused.push(k.clone());
                    }
                    if waiters.contains(&k) {
                        assert!(log.iter().any(|e| e[0] == "resumed" && e[2] == json!(-1)), "{name}: the waiting sender stops");
                    }
                    assert!(w["timers"].as_array().unwrap().iter().all(|t| t != &json!(k)), "{name}: the wake timer goes");
                }
                "resume" => {
                    let given = waiters.contains(&key) && !plan["fromIdx"].is_null();
                    assert_eq!(kinds.contains(&"resumed"), given, "{name}: the resume point");
                    if given {
                        assert_eq!(log[0][2].as_f64(), plan["fromIdx"].as_f64(), "{name}");
                    }
                }
                "stream" => {
                    let head = json!({ "chunkId": frame.get("chunkId"), "size": frame.get("size"), "totalChunks": frame.get("totalChunks") });
                    let head = Value::Object(head.as_object().unwrap().iter().filter(|(_, v)| !v.is_null() || frame.get("totalChunks").is_some_and(Value::is_null)).map(|(k, v)| (k.clone(), v.clone())).collect());
                    let mut s = ask(&m, "streamStart", head.clone());
                    if s.get("need").is_some() {
                        let mut h = head.clone();
                        h["f"] = json!({ "expected": (frame["size"].as_f64().unwrap() / WIRE_CHUNK_RAW).ceil() });
                        s = ask(&m, "streamStart", h);
                    }
                    let opened = s["v"] == json!("open");
                    assert_eq!(kinds.contains(&"start"), opened, "{name}: the streaming head");
                    if let Some(e) = log.iter().find(|e| e[0] == "start") {
                        assert_eq!(e[2].as_f64(), s["totalChunks"].as_f64(), "{name}: its count");
                    }
                    if let Some(wire) = log.iter().find(|e| e[0] == "wire") {
                        let sent = parse(&wire[1]);
                        let reply = match sent.get("refused") {
                            Some(r) => ask(&m, "resumeReply", json!({ "chunkId": frame["chunkId"], "refused": r })),
                            None => ask(&m, "resumeReply", json!({ "chunkId": frame["chunkId"], "fromIdx": sent["fromIdx"] })),
                        };
                        assert_eq!(reply, wire[1], "{name}: the reply character for character");
                    }
                    let r = ask(&m, "streamResumed", json!({ "fromIdx": 0, "totalChunks": s["totalChunks"] }));
                    if opened && !kinds.contains(&"end") {
                        assert_eq!(r["complete"], json!(s["totalChunks"] == json!(0)), "{name}: an empty file completes at once");
                    }
                }
                "streamChunk" => {
                    let entry = streaming_before.as_array().unwrap().iter().find(|e| e[0] == json!(key)).unwrap()[1].clone();
                    let t = ask(&m, "streamChunk", json!({ "dataIsText": frame["data"].is_string(), "idx": frame["idx"], "totalChunks": entry["totalChunks"] }));
                    if t["take"] != json!(true) {
                        assert!(log.is_empty(), "{name}: a refused chunk did something");
                    }
                    if let Some(p) = log.iter().find(|e| e[0] == "progress") {
                        assert_eq!(p[3].as_f64(), t["progress"].as_f64(), "{name}: progress");
                    }
                    for e in log.iter().filter(|e| e[0] == "file" || e[0] == "groupFile") {
                        let f = ask(&m, "filed", present(&[("fileName", entry.get("fileName")), ("fileMime", entry.get("fileMime")), ("groupId", entry.get("groupId"))], json!({ "room": room, "stream": true })));
                        assert_eq!(f["group"], json!(e[0] == "groupFile"), "{name}");
                        assert_eq!(norm(&parse(&f["text"])), norm(&e[2]["text"]), "{name}: the text");
                        assert_eq!(f["type"], e[2]["type"], "{name}: the kind");
                        assert_eq!(f["ack"], json!(kinds.contains(&"ack")), "{name}: the receipt");
                    }
                    if entry.get("fileMime").is_some_and(|x| !x.is_string() && !x.is_null()) {
                        assert_eq!(ask(&m, "filed", json!({ "fileMime": entry["fileMime"], "room": room, "stream": true }))["throws"], json!(true));
                    }
                }
                "start" => {
                    let group = plan["group"] == json!(true);
                    let total = plan["totalChunks"].as_f64().unwrap() as usize;
                    let (map, order, made) = if group { (&mut groups, &mut gorder, &mut gmade) } else { (&mut files, &mut forder, &mut fmade) };
                    *made = true;
                    if !order.contains(&key) {
                        order.push(key.clone());
                    }
                    map.insert(key.clone(), Buf { head: frame.clone(), total, chunks: BTreeMap::new(), received: 0.0 });
                    assert_eq!(kinds, vec!["start"], "{name}");
                }
                "chunk" => {
                    let group = plan["group"] == json!(true);
                    let (map, order) = if group { (&mut groups, &mut gorder) } else { (&mut files, &mut forder) };
                    if let Some(b) = map.get_mut(&key) {
                        let at = slot(&frame["idx"], b.total);
                        let empty = at.is_some_and(|i| !b.chunks.contains_key(&i));
                        let add = ask(&m, "chunkAdd", json!({ "empty": empty, "received": b.received, "totalChunks": b.total }));
                        if add["add"] == json!(true) {
                            b.chunks.insert(at.unwrap(), frame["data"].clone());
                            b.received = add["received"].as_f64().unwrap();
                            if add["complete"] == json!(true) {
                                let f = ask(&m, "filed", present(&[("fileName", b.head.get("fileName")), ("fileMime", b.head.get("fileMime"))], json!({ "room": room, "stream": false })));
                                if f.get("throws").is_some() {
                                    assert_eq!(kinds, vec!["progress"], "{name}: the mime throws, the buffer stays");
                                } else {
                                    let e = log.iter().find(|e| e[0] == "file" || e[0] == "groupFile").unwrap_or_else(|| panic!("{name}: no message"));
                                    let data: String = b.chunks.values().map(|d| d.as_str().unwrap()).collect();
                                    assert_eq!(e[2]["fileData"], json!(format!("{}{data}", parse(&f["dataPrefix"]).as_str().unwrap())), "{name}: the data");
                                    assert_eq!(norm(&parse(&f["text"])), norm(&e[2]["text"]), "{name}: the text");
                                    assert_eq!(f["type"], e[2]["type"], "{name}: the kind");
                                    assert_eq!(f["ack"], json!(kinds.contains(&"ack")), "{name}: the receipt");
                                    map.remove(&key);
                                    order.retain(|k| *k != key);
                                }
                            }
                        }
                    }
                }
                other => panic!("{other}"),
            }
            if fmade || !files.is_empty() {
                assert_eq!(norm(&bufs_view(&files, &forder, fmade)), norm(&web_view(&w["files"])), "{name}: the file buffers after {text}");
            }
            if gmade || !groups.is_empty() {
                assert_eq!(norm(&bufs_view(&groups, &gorder, gmade)), norm(&web_view(&w["groupFiles"])), "{name}: the group buffers after {text}");
            }
            if let Value::Object(r) = &w["refused"] {
                assert_eq!(r["size"].as_f64().unwrap() as usize, refused.len(), "{name}: the refused files");
                assert_eq!(r["first"], json!(refused[0]), "{name}: the oldest refused");
                assert_eq!(r["last"], json!(refused[refused.len() - 1]), "{name}");
            } else {
                let web: Vec<Value> = w["refused"].as_array().unwrap().iter().map(|e| e[0].clone()).collect();
                assert_eq!(web, refused.iter().map(|k| json!(k)).collect::<Vec<_>>(), "{name}: the refused files");
            }
            streaming_before = w["streaming"].clone();
        }
    }
    for v in ["none", "refused", "resume", "stream", "streamChunk", "start", "chunk"] {
        assert!(seen.contains(v), "no step where a frame is {v}");
    }
}
