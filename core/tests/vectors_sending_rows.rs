//! Card 0's part `delivery`, the rows of my sendings (4454bi), against the
//! web app's own run (`vectors/sending-rows.json`, writer
//! `scripts/native-shared/vectors/sending-rows.ts`): from what the stores
//! handed the reader — the orders, the files, the ledger's records, the chat
//! list and its histories, every sending's state, the answers' states, which
//! devices are one person — the three steps through the JSON face must mark
//! the web's chats and keep the web's declined answers.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const T0: f64 = 1_792_584_000_000.0;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/sending-rows.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, q: Value) -> Value {
    match m.query(Card::App, json!({ "delivery": q })) {
        Ok(Value::String(s)) => serde_json::from_str(&s).unwrap(),
        other => panic!("{other:?} for {q}"),
    }
}

fn texts(v: &Value) -> Vec<Value> {
    v.as_array().unwrap().iter().map(|r| json!(r.to_string())).collect()
}

fn earliest(a: &Value, b: &Value) -> Value {
    match (a.as_f64(), b.as_f64()) {
        (None, _) => b.clone(),
        (_, None) => a.clone(),
        (Some(x), Some(y)) => json!(x.min(y) as i64),
    }
}

#[test]
fn every_row_as_the_web_read_it() {
    let v = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let mut marked = 0;
    for (i, s) in v["steps"].as_array().unwrap().iter().enumerate() {
        let now = T0 + s["now"].as_f64().unwrap();
        let (inp, same) = (&s["inputs"], &s["same"]);
        let at = format!("step {i} {}", s["do"]);
        if s["do"] == "declined" {
            let r = ask(&m, json!({ "q": "srRows", "part": "declined", "answers": s["answers"] }));
            assert_eq!(r, s["ret"], "{at}");
            continue;
        }
        let chats = inp["chats"].as_array().unwrap();
        let history = |chat: &str| chats.iter().find(|c| c["id"] == chat).map(|c| c["history"].as_array().unwrap().clone()).unwrap_or_default();
        // messages
        let c = ask(&m, json!({ "q": "srRows", "part": "msgCandidates", "text": inp["text"], "files": inp["files"], "records": texts(&inp["chatRecords"]), "now": now }));
        let mut ids: Vec<Value> = vec![];
        if !c["msgs"].as_array().unwrap().is_empty() {
            let undelivered: Vec<Value> = c["msgs"].as_array().unwrap().iter().filter(|m| inp["states"][m.as_str().unwrap()] == "not-delivered").cloned().collect();
            if !undelivered.is_empty() {
                let chat_ids: Vec<Value> = chats.iter().map(|c| c["id"].clone()).collect();
                let pairs = ask(&m, json!({ "q": "srRows", "part": "msgChats", "undelivered": undelivered, "text": inp["text"], "files": inp["files"], "left": c["left"], "chats": chat_ids, "same": same }));
                let placed: Vec<Value> = pairs.as_array().unwrap().iter().map(|p| {
                    let h = history(p[1].as_str().unwrap());
                    let at = h.iter().position(|x| x["id"] == p[0]).map_or(-1, |i| i as i64);
                    json!({ "msg": p[0], "chat": p[1], "at": at, "len": h.len() })
                }).collect();
                ids.extend(ask(&m, json!({ "q": "srRows", "part": "msgPick", "pairs": placed })).as_array().unwrap().iter().cloned());
            }
        }
        // task invitations
        let rows: Vec<Value> = chats.iter().map(|c| json!({ "id": c["id"], "sortKey": c["sortKey"] })).collect();
        let plan = ask(&m, json!({ "q": "srRows", "part": "taskChecks", "orders": inp["task"], "records": texts(&inp["inviteRecords"]), "chats": rows, "same": same, "now": now }));
        let checks: Vec<Value> = plan["checks"].as_array().unwrap().iter().map(|ch| {
            let last = history(ch["chat"].as_str().unwrap()).last().map(|l| {
                let mut o = json!({ "theirs": l["theirs"] });
                if l["at"].is_number() { o["at"] = l["at"].clone(); }
                o
            }).unwrap_or(Value::Null);
            json!({ "check": ch, "last": last })
        }).collect();
        if !checks.is_empty() {
            for id in ask(&m, json!({ "q": "srRows", "part": "taskPick", "checks": checks })).as_array().unwrap() {
                if !ids.contains(id) { ids.push(id.clone()); }
            }
        }
        marked += ids.len();
        assert_eq!(Value::Array(ids), s["ret"]["chatIds"], "{at}");
        assert_eq!(earliest(&c["nextChangeAt"], &plan["nextChangeAt"]), s["ret"]["nextChangeAt"], "{at}");
    }
    assert!(marked > 3, "chats were marked");
}
