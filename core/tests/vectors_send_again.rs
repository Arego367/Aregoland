//! Card 0's part `delivery`, „Erneut senden" and „Nicht mehr senden"
//! (4454aa), against the web app's own run (`vectors/send-again.json`, writer
//! `scripts/native-shared/vectors/send-again.ts`): from what the stores handed
//! the decision, the core's picks — of them what could go again (its trying
//! ended) — must reach the web's rooms and counts.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/send-again.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, q: Value) -> Value {
    match m.query(Card::App, json!({ "delivery": q })) {
        Ok(Value::String(s)) => serde_json::from_str(&s).unwrap(),
        other => panic!("{other:?} for {q}"),
    }
}

fn text_or_null(v: &Value) -> Value {
    if v.is_string() { v.clone() } else { Value::Null }
}

fn add(rooms: &mut Vec<Value>, r: &Value) {
    if !r.is_null() && !rooms.contains(r) {
        rooms.push(r.clone());
    }
}

#[test]
fn every_tap_as_the_web_sent() {
    let v = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let mut reached = 0;
    for (i, s) in v["steps"].as_array().unwrap().iter().enumerate() {
        let (a, inp) = (&s["args"], &s["inputs"]);
        let what = s["do"].as_str().unwrap();
        let at = format!("step {i} {what} {a}");
        match what {
            "chat" => {
                let items = |k: &str| -> Vec<Value> { inp[k].as_array().unwrap().iter().map(|o| json!({ "msg": o["msg"], "group": text_or_null(&o["group"]) })).collect() };
                let r = ask(&m, json!({ "q": "sa", "part": "chat", "msg": a["msg"], "orders": items("orders"), "files": items("files"), "ended": inp["ended"] }));
                let mut rooms = vec![];
                for (k, list) in [("orders", &r["orders"]), ("files", &r["files"])] {
                    for i in list.as_array().unwrap() {
                        let o = &inp[k][i.as_u64().unwrap() as usize];
                        if o["ended"] == true { add(&mut rooms, &o["room"]); }
                    }
                }
                let record = if inp["record"].is_null() { Value::Null } else { json!(inp["record"].to_string()) };
                let found = if inp["found"].is_null() { Value::Null } else { json!({ "mine": inp["found"]["mine"], "plainText": inp["found"]["plainText"], "group": text_or_null(&inp["found"]["group"]) }) };
                let left = ask(&m, json!({ "q": "sa", "part": "leftText", "record": record, "found": found, "ended": inp["ended"] }));
                for t in left.as_array().unwrap() { add(&mut rooms, &inp["parkRooms"][t.as_str().unwrap()]); }
                reached += rooms.len();
                assert_eq!(Value::Array(rooms), s["ret"], "{at}");
            }
            w if w.starts_with("circle:") => {
                let how = &w[7..];
                let pick = match how {
                    "object" => json!({ "how": "object", "object": a["object"], "id": a["id"] }),
                    h => json!({ "how": h, "group": a["group"] }),
                };
                let open = ask(&m, json!({ "q": "sa", "part": "circleOpen", "pick": pick, "ended": inp["ended"] }));
                let mut rooms = vec![];
                let mut count = 0;
                if open == true {
                    for e in inp["entries"].as_array().unwrap() {
                        let entry = json!({ "group": text_or_null(&e["group"]), "key": e["key"], "evtAction": text_or_null(&e["evtAction"]), "evtGroup": text_or_null(&e["evtGroup"]) });
                        if ask(&m, json!({ "q": "sa", "part": "circlePick", "pick": pick, "entry": entry, "ended": inp["ended"] })) == true && e["ended"] == true {
                            add(&mut rooms, &e["room"]);
                            count += 1;
                        }
                    }
                }
                if how.starts_with("giveUp") {
                    assert_eq!(json!(count), s["ret"], "{at}");
                } else {
                    assert_eq!(Value::Array(rooms), s["ret"], "{at}");
                }
                reached += count;
            }
            "task" => {
                let orders: Vec<Value> = inp["orders"].as_array().unwrap().iter().map(|o| json!({ "target": o["target"], "kind": text_or_null(&o["kind"]), "taskId": text_or_null(&o["taskId"]), "listId": text_or_null(&o["listId"]) })).collect();
                let picked = ask(&m, json!({ "q": "sa", "part": "task", "object": a["object"], "id": a["id"], "orders": orders, "members": a["members"], "same": s["same"] }));
                let mut rooms = vec![];
                for i in picked.as_array().unwrap() {
                    let o = &inp["orders"][i.as_u64().unwrap() as usize];
                    if o["ended"] == true { add(&mut rooms, &o["room"]); }
                }
                let recs: Vec<Value> = inp["records"].as_array().unwrap().iter().map(|r| if r.is_null() { Value::Null } else { json!(r.to_string()) }).collect();
                let left = ask(&m, json!({ "q": "sa", "part": "taskLeft", "records": recs, "members": a["members"], "same": s["same"] }));
                for t in left.as_array().unwrap() { add(&mut rooms, &json!(format!("room:{}", t.as_str().unwrap()))); }
                assert_eq!(Value::Array(rooms), s["ret"], "{at}");
            }
            other => panic!("unknown step {other}"),
        }
    }
    assert!(reached > 5);
}
