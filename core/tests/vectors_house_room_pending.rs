//! The pending queues per pair line against the web app's vectors
//! (house-room-pending.json, 4013e; writer
//! `scripts/native-shared/vectors/house-room-pending.ts`, written before the
//! web ran them on the core). The scenarios replay through the JSON face the
//! way the adapters (`room-task-pending.ts`, `group-event-pending.ts`) call
//! it: the entry card 11 stamped and the lines that hold a queue handed in
//! (`in`), the web's answers from `asked`, and the change event fired where
//! the adapter fires it — the same answer, the same events and the same
//! stored texts.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::viewmodel::{AppModel, Card, CoreError};
use people_rig::*;
use serde_json::{json, Map, Value};

const CHANGED: &str = "aregoland-group-event-pending-changed";

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-room-pending.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn call(m: &mut AppModel, op: &str, args: &Map<String, Value>, clock: i64, write: bool, asked: &[Value]) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..50 {
        let mut q = args.clone();
        q.insert(if write { "op" } else { "q" }.into(), json!(op));
        q.insert("clock".into(), json!(clock.to_string()));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let v = if write { m.act(Card::House, json!({ "roles": q })) } else { m.query(Card::House, json!({ "roles": q })) }?;
        let Some(need) = v.get("need").filter(|_| v.is_object()).cloned() else { return Ok(v) };
        for n in need.as_array().unwrap() {
            let hit = asked
                .iter()
                .find(|a| a["fn"] == n["fn"] && a["args"] == n["args"])
                .unwrap_or_else(|| panic!("{op}: the core asks {}{}, the web never did", n["fn"], n["args"]));
            answers.insert(n["key"].as_str().unwrap().into(), hit["answer"].clone());
        }
    }
    panic!("{op}: still asking");
}

#[test]
fn house_room_pending_vectors() {
    let doc = doc();
    let mut steps = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let now = st["now"].as_i64().unwrap();
            r.now.store(now, Ordering::SeqCst);
            if r.common(st) {
                r.check_after("house-room-pending", &name, i, st);
                continue;
            }
            steps += 1;
            let op = st["op"].as_str().unwrap();
            // (core op, writes, arguments, fires the change event: never / when true / always)
            let (fun, write, names, fires): (&str, bool, &[&str], u8) = match op {
                "rtLoad" => ("loadRoomTaskPending", false, &["roomId"], 0),
                "rtKey" => ("roomTaskPendingKey", false, &["item"], 0),
                "rtAdd" => ("addRoomTaskPending", true, &["roomId", "item"], 0),
                "rtRemove" => ("removeRoomTaskPending", true, &["roomId", "kind", "key", "msg"], 0),
                "hUpsert" => ("handleRoomTaskUpsert", true, &["msg", "sender"], 0),
                "hRemove" => ("handleRoomTaskRemove", true, &["msg", "sender"], 0),
                "hComment" => ("handleRoomTaskComment", true, &["msg", "sender"], 0),
                "geKey" => ("groupEventKey", false, &["evt"], 0),
                "geLoad" => ("loadGroupEventPending", false, &["roomId"], 0),
                "geAdd" => ("addGroupEventPending", true, &["roomId", "peer", "evt"], 1),
                "geWrite" => ("writeGroupEventPending", true, &["roomId", "items"], 2),
                "geRemove" => ("removeGroupEventPending", true, &["roomId", "key"], 2),
                "geRemoveGroup" => ("removeGroupEventPendingForGroup", true, &["groupId"], 2),
                "geState" => ("pendingGroupEventState", false, &["groupId", "action"], 0),
                other => panic!("house-room-pending: no op {other}"),
            };
            let mut args = Map::new();
            for k in names {
                if let Some(t) = st[*k].as_str() {
                    args.insert((*k).into(), json!(t));
                }
            }
            // What the adapter hands in from the web.
            if let Some(item) = st["in"]["item"].as_str() {
                args.insert("item".into(), json!(item));
            }
            if let Some(rooms) = st["in"].get("rooms") {
                args.insert("rooms".into(), json!(rooms.to_string()));
            }
            if op == "geState" {
                args.insert("now".into(), json!(now.to_string()));
            }
            let asked = st["asked"].as_array().cloned().unwrap_or_default();
            let out = thrown(call(&mut r.m, fun, &args, now, write, &asked));
            let mut events: Vec<String> = Vec::new();
            match (&out, fires) {
                (Ok(Value::String(t)), 1) if t == "true" => events.push(CHANGED.into()),
                (Ok(_), 2) => events.push(CHANGED.into()),
                _ => {}
            }
            assert_eq!(ret_text(out), st["ret"], "house-room-pending {name} step {i} ({op}): answer");
            let want: Vec<String> = st["events"].as_array().unwrap().iter().map(s).collect();
            assert_eq!(events, want, "house-room-pending {name} step {i} ({op}): events");
            r.check_after("house-room-pending", &name, i, st);
        }
    }
    assert!(steps >= 150, "house-room-pending: {steps} steps");
}
