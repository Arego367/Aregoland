//! Card 0's part `delivery`, the contact line's delivery memory (4454ah),
//! against the web app's own run (`vectors/contact-delivery.json`, writer
//! `scripts/native-shared/vectors/contact-delivery.ts`): every step replayed
//! through the JSON face `contact-delivery.ts` calls — the platform's half of
//! an open ask (its pid, timer and settle) played as the adapter plays it —
//! must give the web's result and leave the web's stored texts, byte for byte.

use std::collections::BTreeMap;
use std::sync::Arc;

use aregoland_core::doors::{families, keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/contact-delivery.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn act(m: &mut AppModel, a: Value) -> Value {
    match m.act(Card::App, json!({ "delivery": a })).unwrap() {
        Value::String(s) => serde_json::from_str(&s).unwrap(),
        other => panic!("{other}"),
    }
}

const ROOMS: &[&str] = &["AL-ME-0001:AL-PEER-0002", "AL-ME-0001:AL-PEER-0003", "no-room"];

fn stored(store: &MemoryStore) -> Value {
    let mut keys_: Vec<LocalKey> = vec![keys::AREGOLAND_CONTACT_PEER_SEQ.clone()];
    for r in ROOMS {
        keys_.push(families::AREGOLAND_CONTACT_HIST_.key(r));
        keys_.push(families::AREGOLAND_CONTACT_ACKED_.key(r));
    }
    let mut out = BTreeMap::new();
    for k in keys_ {
        if let Some(v) = store.get(&k).unwrap() {
            out.insert(k.name().to_string(), Value::String(String::from_utf8(v).unwrap()));
        }
    }
    json!(out)
}

#[test]
fn every_step_as_the_web_contact_memory_took_it() {
    let v = vectors();
    let store = Arc::new(MemoryStore::default());
    let mut m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    // The platform's half of the asks: room → (pid, asked, t0) with the timer standing.
    let mut open: BTreeMap<String, (String, u64, i64)> = BTreeMap::new();
    let mut pids: Vec<String> = Vec::new();
    let mut done: BTreeMap<String, Value> = BTreeMap::new();
    for (i, step) in v["steps"].as_array().unwrap().iter().enumerate() {
        let a: Value = serde_json::from_str(step["args"].as_str().unwrap()).unwrap();
        let op = a["op"].as_str().unwrap();
        let now = a["now"].as_i64().unwrap();
        let at = format!("step {i} ({op})");
        let key = || format!("{}|{}|{}", a["room"].as_str().unwrap(), a["kind"].as_str().unwrap(), a["key"].as_str().unwrap());
        let mut sunk: Vec<Value> = vec![];
        let result = match op {
            "record" => act(&mut m, json!({ "op": "cRecord", "room": a["room"], "kind": a["kind"], "key": a["key"], "now": now })),
            "recordMany" => {
                let mut last = Value::Null;
                for k in a["keys"].as_array().unwrap() {
                    last = act(&mut m, json!({ "op": "cRecord", "room": a["room"], "kind": a["kind"], "key": k, "now": now }));
                }
                last
            }
            "forget" => act(&mut m, json!({ "op": "cForget", "room": a["room"], "kind": a["kind"], "key": a["key"] })),
            "clear" => act(&mut m, json!({ "op": "cClear", "room": a["room"] })),
            "peerSeq" => act(&mut m, json!({ "op": "cPeerSeq", "room": a["room"] })),
            "savePeer" => act(&mut m, json!({ "op": "cSavePeer", "room": a["room"], "seq": a["seq"] })),
            "delta" => act(&mut m, json!({ "op": "cDelta", "room": a["room"], "since": a["since"], "now": now })),
            "askState" => act(&mut m, json!({ "op": "cAskState", "room": a["room"], "now": now })),
            "answerState" => act(&mut m, json!({ "op": "cAnswerState", "room": a["room"], "now": now })),
            "answerHaveOk" => act(&mut m, json!({ "op": "cAnswerHaveOk", "room": a["room"], "now": now })),
            "mark" => act(&mut m, json!({ "op": "cMark", "key": key(), "unacked": a["unacked"], "now": now })),
            "unmark" => act(&mut m, json!({ "op": "cUnmark", "key": key() })),
            "recent" => act(&mut m, json!({ "op": "cRecent", "key": key(), "unacked": a["unacked"], "now": now })),
            "dueIn" => act(&mut m, json!({ "op": "cDueIn", "key": key(), "unacked": a["unacked"], "now": now })),
            "closed" => act(&mut m, json!({ "op": "cClosed", "room": a["room"], "now": now })),
            "issued" => act(&mut m, json!({ "op": "cIssued", "room": a["room"], "ids": a["ids"], "now": now })),
            "hasIssued" => act(&mut m, json!({ "op": "cHasIssued", "room": a["room"], "id": a["id"], "now": now })),
            "parse" => act(&mut m, json!({ "op": "cParse", "raw": a["raw"] })),
            "parseMany" => {
                let raw: Vec<Value> = (0..a["n"].as_u64().unwrap()).map(|i| json!({ "k": "msg", "id": format!("p{i}") })).collect();
                json!(act(&mut m, json!({ "op": "cParse", "raw": raw })).as_array().unwrap().len())
            }
            "answerHave" => act(&mut m, json!({ "op": "cAnswerHave", "room": a["room"], "items": a["items"], "now": now })),
            "open" => json!(open.contains_key(a["room"].as_str().unwrap())),
            "askedRecently" => act(&mut m, json!({ "op": "cAsked", "room": a["room"], "id": a["id"], "now": now })),
            "begin" => {
                let room = a["room"].as_str().unwrap().to_string();
                if let Some((pid, _, _)) = open.get(&room) {
                    json!(pid)
                } else {
                    // The pid the web drew, read back from its own answer.
                    let pid = step["result"].as_str().unwrap().to_string();
                    let r = act(&mut m, json!({ "op": "cBegin", "room": room, "items": a["items"], "pid": pid, "now": now }));
                    open.insert(room, (pid.clone(), r["asked"].as_u64().unwrap(), now));
                    pids.push(pid.clone());
                    json!(pid)
                }
            }
            "settle" => {
                let room = a["room"].as_str().unwrap().to_string();
                let pid = if a["pid"] == json!("@last") { pids.last().unwrap().clone() } else { a["pid"].as_str().unwrap().to_string() };
                if open.get(&room).is_some_and(|(p, _, _)| *p == pid) {
                    open.remove(&room);
                    let not_sent = a["outcome"]["answered"] == json!(false) && a["outcome"]["why"] == json!("not-sent");
                    act(&mut m, json!({ "op": "cSettle", "room": room, "pid": pid, "notSent": not_sent }));
                    done.insert(pid, a["outcome"].clone());
                }
                Value::Null
            }
            "apply" => {
                let room = a["room"].as_str().unwrap().to_string();
                let pid = if a["pid"] == json!("@last") { pids.last().unwrap().clone() } else { a["pid"].as_str().unwrap().to_string() };
                match open.get(&room) {
                    Some((p, _, _)) if *p == pid => {
                        let s = act(&mut m, json!({ "op": "cApply", "room": room, "pid": pid, "have": a["have"] }));
                        let (msgs, pkts) = (s["messageIds"].as_array().unwrap().clone(), s["packetIds"].as_array().unwrap().clone());
                        if !msgs.is_empty() {
                            let mut l = vec![json!("msg")];
                            l.extend(msgs.clone());
                            sunk.push(json!(l));
                        }
                        if !pkts.is_empty() {
                            let mut l = vec![json!("pkt")];
                            l.extend(pkts.clone());
                            sunk.push(json!(l));
                        }
                        open.remove(&room);
                        act(&mut m, json!({ "op": "cSettle", "room": room, "pid": pid, "notSent": false }));
                        done.insert(pid, json!({ "answered": true, "asked": s["asked"], "have": msgs.len() + pkts.len(), "ms": now - s["t0"].as_i64().unwrap() }));
                        json!(true)
                    }
                    _ => json!(false),
                }
            }
            "timer" => {
                // Every open ask's timer fires: a timeout, nothing given back. How many
                // timers stood is the platform's count (its other timers among them).
                let fired = step["result"].clone();
                for (room, (pid, asked, t0)) in std::mem::take(&mut open) {
                    act(&mut m, json!({ "op": "cSettle", "room": room, "pid": pid, "notSent": false }));
                    done.insert(pid, json!({ "answered": false, "asked": asked, "why": "timeout", "ms": now - t0 }));
                }
                fired
            }
            other => panic!("unknown op {other}"),
        };
        let result = match op {
            // The web's void functions answer nothing.
            "forget" | "clear" | "savePeer" | "mark" | "unmark" | "closed" | "issued" => Value::Null,
            _ => result,
        };
        assert_eq!(result, step["result"], "{at}: result");
        assert_eq!(stored(&store), step["stored"], "{at}: stored texts");
        assert_eq!(json!(sunk), step["sunk"], "{at}: receipts to the sinks");
        assert_eq!(json!(done), step["done"], "{at}: asks settled");
    }
}
