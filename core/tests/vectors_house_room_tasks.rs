//! A house's room-task records against the web app's vectors
//! (house-room-tasks.json, 4013b; writer
//! `scripts/native-shared/vectors/house-room-tasks.ts`, written before the
//! web ran them on the core). The scenarios replay through the JSON face the
//! way the adapter (`room-tasks.ts`) calls it: the ids the web drew handed
//! in, a patch as its entries (an `undefined` member marked), the web's
//! other parts answered from the step's `asked`, and the send events built
//! from the targets the core names — the same answer, the same events and
//! the same stored texts.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::viewmodel::{AppModel, Card, CoreError};
use people_rig::*;
use serde_json::{json, Map, Value};

const SEND: &str = "aregoland-send-room-task-upsert";

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-room-tasks.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// One op, answered round by round from what the web said (`asked`).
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

/// The patch the adapter sends: `withUndef(step, patch)` as its entries.
fn patch_wire(st: &Value) -> String {
    let patch = Jv::parse(st["patch"].as_str().unwrap_or("{}")).unwrap();
    let mut entries: Vec<(String, Option<Jv>)> = Vec::new();
    let mut put = |k: &str, v: Option<Jv>| match entries.iter_mut().find(|(n, _)| n == k) {
        Some(slot) => slot.1 = v,
        None => entries.push((k.to_string(), v)),
    };
    for k in st["undefFront"].as_array().into_iter().flatten() {
        put(k.as_str().unwrap(), None);
    }
    if let Jv::Obj(o) = &patch {
        for (k, v) in o.iter() {
            put(k, Some(v.clone()));
        }
    }
    for k in st["undefBack"].as_array().into_iter().flatten() {
        put(k.as_str().unwrap(), None);
    }
    let list: Vec<Value> = entries.iter().map(|(k, v)| json!([k, v.as_ref().map(Jv::text)])).collect();
    json!({ "entries": list }).to_string()
}

/// `JSON.stringify(detail)` of a send event, the task as the caller's (or
/// without its proof).
fn send_event(space: &str, task: &str, to: &Value, strip: bool) -> String {
    let mut t = Jv::parse(task).unwrap();
    if strip {
        if let Jv::Obj(o) = &mut t {
            o.remove("proofAttachment");
        }
    }
    format!("{SEND} {{\"msg\":{{\"_t\":\"room_task_upsert\",\"spaceId\":{space},\"task\":{}}},\"recipientDeviceIds\":{}}}", t.text(), to)
}

#[test]
fn house_room_tasks_vectors() {
    let doc = doc();
    let mut steps = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, step) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let now = step["now"].as_i64().unwrap();
            r.now.store(now, Ordering::SeqCst);
            if r.common(step) {
                r.check_after("house-room-tasks", &name, i, step);
                continue;
            }
            steps += 1;
            // An `nth` step: its call stands in `resolved`.
            let st = if step["op"] == "nth" { &step["resolved"] } else { step };
            let op = st["op"].as_str().unwrap();
            let (fun, write) = match op {
                "load" => ("loadRoomTasks", false),
                "get" => ("getRoomTask", false),
                "occurrence" => ("roomTaskOccurrenceId", false),
                "tomb" => ("isRoomTaskTombstoned", false),
                "comments" => ("loadRoomTaskComments", false),
                "createAllowed" => ("createAllowed", false),
                "memberIds" => ("loadRoomMemberIds", false),
                "fanOut" => ("roomTaskFanOut", false),
                "save" => ("saveRoomTasks", true),
                "saveComments" => ("saveRoomTaskComments", true),
                "add" => ("addRoomTask", true),
                "complete" => ("completeRoomTaskOccurrence", true),
                "update" => ("updateRoomTask", true),
                "remove" => ("removeRoomTask", true),
                "apply" => ("applyIncomingRoomTask", true),
                "removeIn" => ("applyIncomingRoomTaskRemove", true),
                "comment" => ("addRoomTaskComment", true),
                "commentIn" => ("applyIncomingRoomTaskComment", true),
                other => panic!("house-room-tasks: no op {other}"),
            };
            // The arguments the adapter hands each function.
            let names: &[&str] = match op {
                "load" | "comments" | "memberIds" => &["spaceId"],
                "get" | "tomb" | "complete" => &["spaceId", "taskId"],
                "occurrence" => &["task"],
                "createAllowed" => &["spaceId", "userId"],
                "fanOut" => &["spaceId", "task"],
                "save" => &["spaceId", "tasks"],
                "saveComments" => &["spaceId", "comments"],
                "add" | "comment" => &["spaceId", "input"],
                "update" => &["spaceId", "taskId"],
                "remove" => &["spaceId", "taskId", "deletedAt"],
                "apply" | "commentIn" => &["spaceId", "raw", "senderId"],
                "removeIn" => &["spaceId", "taskId", "removedAt", "senderId"],
                _ => &[],
            };
            let mut args = Map::new();
            for k in names {
                if let Some(t) = st[*k].as_str() {
                    args.insert((*k).into(), json!(t));
                }
            }
            match op {
                "add" | "comment" => {
                    args.insert("id".into(), json!(json!(step["ids"][0].as_str().unwrap()).to_string()));
                }
                "update" => {
                    args.insert("patch".into(), json!(patch_wire(st)));
                }
                "createAllowed" => {
                    // `isChildAccount()`: the web's own answer, from the identity it holds.
                    let child = r.committed("aregoland_identity").and_then(|t| serde_json::from_str::<Value>(&t).ok()).is_some_and(|v| v["is_child"] == json!(true));
                    args.insert("child".into(), json!(child.to_string()));
                }
                _ => {}
            }
            let asked = step["asked"].as_array().cloned().unwrap_or_default();
            let out = thrown(call(&mut r.m, fun, &args, now, write, &asked));
            let mut events: Vec<String> = Vec::new();
            let got = if op == "fanOut" {
                match &out {
                    Ok(Value::String(t)) => {
                        let sends: Value = serde_json::from_str(t).unwrap();
                        for send in sends.as_array().unwrap() {
                            events.push(send_event(st["spaceId"].as_str().unwrap(), st["task"].as_str().unwrap(), &send["to"], send["strip"] == json!(true)));
                        }
                        Value::Null
                    }
                    other => ret_text(other.clone()),
                }
            } else {
                ret_text(out)
            };
            assert_eq!(got, step["ret"], "house-room-tasks {name} step {i} ({op}): answer");
            let want: Vec<String> = step["events"].as_array().unwrap().iter().map(s).collect();
            assert_eq!(events, want, "house-room-tasks {name} step {i} ({op}): events");
            r.check_after("house-room-tasks", &name, i, step);
        }
    }
    assert!(steps >= 500, "house-room-tasks: {steps} steps");
}
