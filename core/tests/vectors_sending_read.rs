//! Card 0's part `delivery`, what a surface reads about its sendings — the
//! states per object (4454g), against the web app's own run
//! (`vectors/sending-read.json`, writer `scripts/native-shared/vectors/sending-read.ts`):
//! every reader call replayed through the JSON face with what its gatherers
//! handed it — the ledger records, the orders, the circle entries, the files
//! and their bytes, which devices are one person — must answer as the web did.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const T0: f64 = 1_792_584_000_000.0; // FIXED_NOW of the writer's env

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/sending-read.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Value {
    match m.query(Card::App, json!({ "delivery": q })) {
        Ok(Value::String(s)) => serde_json::from_str(&s).unwrap(),
        other => panic!("{other:?} for {q}"),
    }
}

fn rec(v: &Value) -> Value {
    if v.is_null() { Value::Null } else { Value::String(v.to_string()) }
}

/// An order as the adapter hands it: the order's own text fields, the deadlines.
fn order(o: &Value) -> Value {
    let mut out = Map::new();
    out.insert("target".into(), o["target"].clone());
    if let Some(r) = o.get("receipt") {
        out.insert("receipt".into(), r.clone());
    }
    for (k, v) in [("triesUntil", &o["triesUntil"]), ("held", &o["held"])] {
        if v.is_number() {
            out.insert(k.into(), v.clone());
        }
    }
    for k in ["kind", "eventId", "taskId", "listId"] {
        if let Some(Value::String(s)) = o["order"].get(k) {
            out.insert(k.into(), json!(s));
        }
    }
    Value::Object(out)
}

fn orders(v: &Value) -> Value {
    Value::Array(v.as_array().unwrap().iter().map(order).collect())
}

fn circle(v: &Value) -> Value {
    Value::Array(
        v.as_array()
            .unwrap()
            .iter()
            .map(|e| {
                let mut o = json!({ "groupId": e["groupId"], "key": e["key"], "target": e["target"] });
                if e["triesUntil"].is_number() {
                    o["triesUntil"] = e["triesUntil"].clone();
                }
                o
            })
            .collect(),
    )
}

fn sorted(mut v: Vec<String>) -> Vec<String> {
    v.sort();
    v
}

#[test]
fn every_reader_as_the_web_read() {
    let v = vectors();
    let m = model();
    let mut counted = std::collections::BTreeMap::<String, usize>::new();
    for (i, s) in v["steps"].as_array().unwrap().iter().enumerate() {
        let what = s["do"].as_str().unwrap();
        let now = T0 + s["now"].as_f64().unwrap();
        let (a, inp, same) = (&s["args"], &s["inputs"], &s["same"]);
        let at = format!("step {i} {what} {a}");
        *counted.entry(what.to_string()).or_default() += 1;
        match what {
            "chat" => {
                let files: Vec<Value> = inp["files"].as_array().unwrap().iter().map(|f| {
                    let mut o = json!({ "msgId": f["msgId"], "target": f["target"], "ended": f["ended"] });
                    if f["held"].is_number() { o["held"] = f["held"].clone(); }
                    o
                }).collect();
                let records: Map<String, Value> = inp["records"].as_object().unwrap().iter().map(|(k, r)| (k.clone(), rec(r))).collect();
                let r = ask(&m, json!({ "q": "srState", "kind": "chat", "msgs": a, "records": records, "text": orders(&inp["text"]), "files": files, "same": same, "now": now }));
                let states: Map<String, Value> = r["states"].as_array().unwrap().iter().map(|p| (p[0].as_str().unwrap().to_string(), p[1].clone())).collect();
                assert_eq!(Value::Object(states), s["ret"]["states"], "{at}");
                let mut gone = vec![];
                for c in r["check"].as_array().unwrap() {
                    let have: Vec<Value> = c[1].as_array().unwrap().iter().map(|i| inp["files"][i.as_u64().unwrap() as usize]["hasBytes"].clone()).collect();
                    if ask(&m, json!({ "q": "srBytesGone", "have": have })) == json!(true) {
                        gone.push(c[0].as_str().unwrap().to_string());
                    }
                }
                let want: Vec<String> = s["ret"]["bytesGone"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
                assert_eq!(sorted(gone), want, "{at}");
                assert_eq!(r["nextChangeAt"], s["ret"]["nextChangeAt"], "{at}");
            }
            "invitation" => {
                let r = ask(&m, json!({ "q": "srState", "kind": "invitation", "id": a["id"], "invitees": a["invitees"], "me": "ME",
                    "record": rec(&inp["record"]), "first": rec(&inp["first"]), "removal": rec(&inp["withdrawal"]), "calendar": orders(&inp["calendar"]), "same": same, "now": now }));
                assert_eq!(r, s["ret"], "{at}");
            }
            "withdrawal" => {
                let r = ask(&m, json!({ "q": "srState", "kind": "withdrawal", "object": a["object"], "id": a["id"], "record": rec(&inp["record"]), "orders": orders(&inp["orders"]), "same": same, "now": now }));
                assert_eq!(r, s["ret"], "{at}");
            }
            "task" => {
                let prefix = if a["object"] == "task" { String::new() } else { format!("list-item-status:{}:", a["id"].as_str().unwrap()) };
                let status: Vec<Value> = inp["status"].as_array().unwrap().iter().map(rec).collect();
                let r = ask(&m, json!({ "q": "srState", "kind": "task", "object": a["object"], "id": a["id"], "members": a["members"], "me": "ME", "task": orders(&inp["task"]),
                    "invite": rec(&inp["invite"]), "first": rec(&inp["first"]), "status": status, "prefix": prefix, "removal": rec(&inp["withdrawal"]), "same": same, "now": now }));
                assert_eq!(r, s["ret"], "{at}");
            }
            "answer" => {
                let r = ask(&m, json!({ "q": "srState", "kind": "answer", "id": a["id"], "record": rec(&inp["record"]), "calendar": orders(&inp["calendar"]), "same": same, "now": now }));
                assert_eq!(r, s["ret"], "{at}");
            }
            "circleObject" => {
                let sending = format!("circle:{}:{}", a["object"].as_str().unwrap(), a["id"].as_str().unwrap());
                let entries: Vec<Value> = circle(&inp["circle"]).as_array().unwrap().iter().filter(|e| e["key"] == sending.as_str()).cloned().collect();
                let r = ask(&m, json!({ "q": "srState", "kind": "circleObject", "sending": sending, "record": rec(&inp["record"]), "circle": entries, "same": same, "now": now }));
                assert_eq!(r, s["ret"], "{at}");
            }
            "circleGroups" => {
                let entries: Vec<Value> = circle(&inp["circle"]).as_array().unwrap().iter().filter(|e| e["groupId"].as_str().is_some_and(|g| !g.is_empty())).cloned().collect();
                let r = ask(&m, json!({ "q": "srState", "kind": "circleGroups", "circle": entries, "same": same, "now": now }));
                let states: Map<String, Value> = r["states"].as_array().unwrap().iter().map(|p| (p[0].as_str().unwrap().to_string(), p[1].clone())).collect();
                assert_eq!(Value::Object(states), s["ret"]["states"], "{at}");
                assert_eq!(r["nextChangeAt"], s["ret"]["nextChangeAt"], "{at}");
            }
            "fits" => {
                let members: Vec<&str> = a["members"].as_array().unwrap().iter().map(|x| x.as_str().unwrap()).collect();
                let target = a["target"].as_str().unwrap();
                let pairs: Vec<Value> = same.as_array().unwrap().iter().filter(|p| p[1] == target && members.contains(&p[0].as_str().unwrap())).cloned().collect();
                let kind = if a["kind"].is_string() { a["kind"].clone() } else { Value::Null };
                let r = ask(&m, json!({ "q": "srFits", "object": a["object"], "kind": kind, "target": target, "members": a["members"], "same": pairs }));
                assert_eq!(r, s["ret"], "{at}");
            }
            other => panic!("unknown step {other}"),
        }
    }
    for k in ["chat", "invitation", "withdrawal", "task", "answer", "circleObject", "circleGroups", "fits"] {
        assert!(counted.get(k).copied().unwrap_or(0) >= 4, "{k} replayed");
    }
}
