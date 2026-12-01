//! The files on their way into a chat against the web app's vectors
//! (incoming-transfers.json, 4933d; writer
//! `scripts/native-shared/vectors/incoming-transfers.ts`, written from
//! `incoming-transfers.ts` before it ran on the core). Every step replays
//! through card App's part `incoming` as the adapters ask it — the kind, the
//! stall, bytes and percent, the bar's text and its numbers, and the list's
//! counts at every head and piece — with the calls the web made and the list
//! after each step, byte for byte as the web wrote them. The list itself (its
//! order, the bubble's place and number) is the web's and is kept here.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/incoming-transfers.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "incoming": { "q": q, "a": a.to_string() } })).unwrap()
}

/// `{"num": "…"}` → the text; null stays null.
fn num(v: &Value) -> Value {
    if v.is_null() { Value::Null } else { v["num"].clone() }
}

fn wrap(v: &Value) -> Value {
    if v.is_null() { Value::Null } else { json!({ "num": v }) }
}

/// One bubble of the web's list, its numbers as `String(n)`.
#[derive(Clone)]
struct Entry {
    line: String,
    chat: String,
    msg: String,
    received: Value,
    total: Value,
    last_at: Value,
    seq: u64,
    size: Value,
}

impl Entry {
    fn shown(&self) -> Value {
        json!({
            "lineKey": self.line, "chatRoomId": self.chat, "msgId": self.msg, "received": wrap(&self.received),
            "totalChunks": wrap(&self.total), "lastAt": wrap(&self.last_at), "seq": { "num": self.seq.to_string() }, "size": wrap(&self.size),
        })
    }
}

#[test]
fn every_step_as_the_web_took_it() {
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 1500);
    let m = core();
    let mut seen = std::collections::BTreeMap::<String, usize>::new();
    let mut list: Vec<Entry> = Vec::new();
    let mut counter = 0u64;
    let mut script = String::new();
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let f = s["fn"].as_str().unwrap();
        let args: Value = serde_json::from_str(s["args"].as_str().unwrap()).unwrap();
        let mut calls: Vec<Value> = Vec::new();
        if f.starts_with("list.") {
            // A new sequence starts with an empty list.
            let this = name.split(" #").next().unwrap().to_string();
            if this != script {
                script = this;
                list.clear();
                counter = 0;
            }
        }
        let got: Value = match f {
            "kind" => ask(&m, "kind", json!({ "mime": args[0], "name": args[1] })),
            "numbers" => ask(&m, "numbers", json!({})),
            "stalled" => ask(&m, "stalled", json!({ "lastAt": num(&args[0]), "now": num(&args[1]) })),
            "bytes" => {
                let t = &args[0];
                wrap(&ask(&m, "bytes", json!({ "size": num(&t["size"]), "received": num(&t["received"]), "totalChunks": num(&t["totalChunks"]) })))
            }
            "percent" => wrap(&ask(&m, "percent", json!({ "received": num(&args[0]["received"]), "totalChunks": num(&args[0]["totalChunks"]) }))),
            "label" => {
                let t = &args[0];
                let l = ask(
                    &m,
                    "label",
                    json!({ "size": num(&t["size"]), "received": num(&t["received"]), "totalChunks": num(&t["totalChunks"]), "lastAt": num(&t["lastAt"]), "now": num(&args[1]) }),
                );
                let key = l["key"].as_str().unwrap();
                if let Some(done) = l.get("done") {
                    let (d, t) = (done.as_str().unwrap(), l["total"].as_str().unwrap());
                    calls.push(json!(["fmt", d]));
                    calls.push(json!(["fmt", t]));
                    let o = json!({ "done": format!("fmt({d})"), "total": format!("fmt({t})") });
                    calls.push(json!(["t", key, o]));
                    json!(format!("{key}|{{\"done\":\"fmt({d})\",\"total\":\"fmt({t})\"}}"))
                } else {
                    let p = l["percent"].as_str().unwrap();
                    calls.push(json!(["t", key, { "percent": { "num": p } }]));
                    json!(format!("{key}|{{\"percent\":{{\"num\":\"{p}\"}}}}"))
                }
            }
            "list.start" => {
                let h = &args[0];
                let line = h["lineKey"].as_str().unwrap();
                let (chat, msg) = (h["chatRoomId"].as_str().unwrap(), h["msgId"].as_str().unwrap());
                let had = list.iter().position(|e| e.line == line);
                let same = list.iter().position(|e| e.chat == chat && e.msg == msg && e.line != line);
                let same_entry = same.map(|i| list[i].clone());
                let had_entry = had.map(|i| list[i].clone());
                if let Some(i) = same {
                    list.remove(i);
                }
                let received = ask(
                    &m,
                    "startReceived",
                    json!({
                        "received": h.get("received").map_or(Value::Null, num),
                        "had": had_entry.as_ref().map_or(Value::Null, |e| e.received.clone()),
                        "same": same_entry.as_ref().map_or(Value::Null, |e| e.received.clone()),
                    }),
                );
                let seq = match (&had_entry, &same_entry) {
                    (Some(e), _) | (None, Some(e)) => e.seq,
                    (None, None) => {
                        counter += 1;
                        counter
                    }
                };
                let e = Entry {
                    line: line.into(),
                    chat: chat.into(),
                    msg: msg.into(),
                    received,
                    total: num(&h["totalChunks"]),
                    last_at: num(&args[1]),
                    seq,
                    size: num(&h["size"]),
                };
                match list.iter().position(|x| x.line == line) {
                    Some(i) => list[i] = e,
                    None => list.push(e),
                }
                calls.push(json!(["now"]));
                Value::Null
            }
            "list.progress" => {
                let line = args[0].as_str().unwrap();
                if let Some(e) = list.iter_mut().find(|e| e.line == line) {
                    e.received = ask(&m, "progress", json!({ "had": e.received, "received": num(&args[1]), "totalChunks": e.total }));
                    e.last_at = num(&args[2]);
                    calls.push(json!(["soon"]));
                }
                Value::Null
            }
            "list.end" => {
                let line = args[0].as_str().unwrap();
                if let Some(i) = list.iter().position(|e| e.line == line) {
                    list.remove(i);
                    calls.push(json!(["now"]));
                }
                Value::Null
            }
            "list.for" => {
                let chat = args[0].as_str().unwrap();
                let mut mine: Vec<&Entry> = list.iter().filter(|e| e.chat == chat).collect();
                mine.sort_by_key(|e| e.seq);
                json!(mine.iter().map(|e| e.line.clone()).collect::<Vec<_>>())
            }
            other => panic!("{name}: unknown fn {other}"),
        };
        let want = match s["ret"].as_str() {
            None => Value::Null,
            Some(r) => serde_json::from_str(r).unwrap(),
        };
        assert_eq!(got, want, "{name}");
        let want: Value = serde_json::from_str(s["calls"].as_str().unwrap()).unwrap();
        assert_eq!(Value::Array(calls), want, "{name}: what was asked");
        if let Some(state) = s["state"].as_str() {
            let want: Value = serde_json::from_str(state).unwrap();
            assert_eq!(Value::Array(list.iter().map(Entry::shown).collect()), want, "{name}: the list after");
        }
        *seen.entry(f.to_string()).or_default() += 1;
    }
    assert_eq!(seen.len(), 10, "{seen:?}");
    assert!(seen["kind"] >= 300 && seen["bytes"] >= 1000 && seen["label"] >= 150 && seen["list.start"] >= 200 && seen["list.progress"] >= 200, "{seen:?}");
}
