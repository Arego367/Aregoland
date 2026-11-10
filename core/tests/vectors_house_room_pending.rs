//! The pending queues per pair line against the web app's vectors
//! (house-room-pending.json, 4013e; writer
//! `scripts/native-shared/vectors/house-room-pending.ts`, written before the
//! web ran them on the core). The scenarios replay through the JSON face the
//! way the adapters (`room-task-pending.ts`, `group-event-pending.ts`) call
//! it: the entry card 11 stamped handed in (`in`), the web's answers from
//! `asked`, and the change event fired where the adapter fires it — the same
//! answer, the same events and the same stored texts. Since 4348 the
//! group-event queue lies in the travelling pot: its steps carry the lists
//! handed in (`in.queue`, `in.queues`) and the lists laid (`wrote`), and the
//! core's answer on them must be those.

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
            // The arguments as values: the vector file keeps the lists the web
            // handed in with sorted members (`stableJson`), the web recorded its
            // questions in its own member order — the same entry either way.
            let parsed = |v: &Value| -> Vec<Value> {
                v.as_array().unwrap().iter().map(|t| t.as_str().and_then(|t| serde_json::from_str(t).ok()).unwrap_or(Value::Null)).collect()
            };
            let hit = asked
                .iter()
                .find(|a| a["fn"] == n["fn"] && parsed(&a["args"]) == parsed(&n["args"]))
                .unwrap_or_else(|| panic!("{op}: the core asks {}{}, the web never did", n["fn"], n["args"]));
            answers.insert(n["key"].as_str().unwrap().into(), hit["answer"].clone());
        }
    }
    panic!("{op}: still asking");
}

/// A list without the pot's own mark of each entry's order (`_receipt.order`,
/// `circle-pot.ts`) — the pot's identity of an entry, minted when it is laid,
/// not a rule of the queue.
fn unmarked(list: &Value) -> Value {
    let mut v = list.clone();
    if let Some(a) = v.as_array_mut() {
        for e in a {
            if let Some(r) = e.get_mut("_receipt").and_then(Value::as_object_mut) {
                r.remove("order");
            }
        }
    }
    v
}

/// The core's answer against the web's: the same value, or the same throw.
fn answers_as(out: Result<Value, Value>, st: &Value, at: &str) {
    match (out, st["ret"].as_str()) {
        (Ok(v), Some(t)) => assert_eq!(v, serde_json::from_str::<Value>(t).unwrap(), "{at}: answer"),
        (Err(e), _) => assert_eq!(e, st["ret"], "{at}: the throw"),
        (Ok(v), None) => panic!("{at}: the core answers {v} where the web threw {}", st["ret"]),
    }
}

/// One group-event step: the core's answer on the lists the web handed in.
fn group_event_step(m: &mut AppModel, name: &str, i: usize, st: &Value, now: i64) {
    let at = format!("house-room-pending {name} step {i} ({})", st["op"]);
    let asked = st["asked"].as_array().cloned().unwrap_or_default();
    let text = |v: &Value| json!(v.to_string());
    let mut ask = |op: &str, args: Map<String, Value>| -> Result<Value, Value> {
        thrown(call(m, op, &args, now, false, &asked)).map(|v| match v {
            Value::String(t) => serde_json::from_str(&t).unwrap(),
            other => other,
        })
    };
    let threw = st["ret"].get("throws").is_some();
    let op = st["op"].as_str().unwrap();
    // The adapter fires the change event after a park that held, and after
    // every write, removal and group clearing; never on a read.
    let fires = match op {
        "geAdd" => st["ret"] == json!("true"),
        "geWrite" | "geRemove" | "geRemoveGroup" => !threw,
        _ => false,
    };
    // The pot's own change event (`aregoland-delivery-queue-changed`) comes
    // with every write of the pot; the queue's is the one the adapter fires.
    let events: Vec<String> = st["events"].as_array().unwrap().iter().map(s).filter(|e| e == CHANGED).collect();
    assert_eq!(events, if fires { vec![CHANGED.to_string()] } else { Vec::new() }, "{at}: events");
    match op {
        // The web's own writer: it lays the list as given.
        "geWrite" => {}
        "geLoad" => {
            let out = ask("groupEventsAsLoaded", Map::from_iter([("queue".into(), text(&st["in"]["queue"]))]));
            answers_as(out, st, &at);
        }
        "geAdd" => {
            let mut args = Map::from_iter([("queue".into(), text(&st["in"]["queue"])), ("item".into(), st["in"]["item"].clone())]);
            for k in ["peer", "evt"] {
                if st[k].is_string() {
                    args.insert(k.into(), st[k].clone());
                }
            }
            let out = ask("groupEventsParked", args);
            if threw {
                // A queued entry the rules cannot read (no event) throws, as on the web.
                assert_eq!(out.err(), Some(st["ret"].clone()), "{at}: the core parks where the web threw");
                return;
            }
            let out = out.unwrap_or_else(|e| panic!("{at}: {e}"));
            if st["ret"] == json!("true") {
                assert_eq!(unmarked(&out), unmarked(&st["wrote"]), "{at}: the list laid");
            }
        }
        "geRemove" => {
            let mut args = Map::from_iter([("queue".into(), text(&st["in"]["queue"]))]);
            if st["key"].is_string() {
                args.insert("key".into(), st["key"].clone());
            }
            let out = ask("groupEventsWithoutKey", args);
            if threw {
                assert_eq!(out.err(), Some(st["ret"].clone()), "{at}: the core removes where the web threw");
                return;
            }
            let out = out.unwrap_or_else(|e| panic!("{at}: {e}"));
            assert_eq!(unmarked(&out), unmarked(&st["wrote"]), "{at}: the list laid");
        }
        "geRemoveGroup" => {
            for (room, queue) in st["in"]["queues"].as_object().unwrap() {
                let mut args = Map::from_iter([("queue".into(), text(queue))]);
                if st["groupId"].is_string() {
                    args.insert("groupId".into(), st["groupId"].clone());
                }
                let out = ask("groupEventsWithoutGroup", args);
                if threw {
                    if out.is_err() {
                        assert_eq!(out.err(), Some(st["ret"].clone()), "{at}");
                        return;
                    }
                    continue;
                }
                let out = out.unwrap_or_else(|e| panic!("{at}: {e}"));
                assert_eq!(unmarked(&out), unmarked(&st["wrote"][room]), "{at}: the list laid on {room}");
            }
        }
        "geState" => {
            let queues: Vec<Value> = st["in"]["queues"].as_object().unwrap().values().cloned().collect();
            let mut args = Map::from_iter([("queues".into(), text(&json!(queues))), ("now".into(), json!(now.to_string()))]);
            for k in ["groupId", "action"] {
                if st[k].is_string() {
                    args.insert(k.into(), st[k].clone());
                }
            }
            answers_as(ask("groupEventsState", args), st, &at);
        }
        other => panic!("{at}: no op {other}"),
    }
}

/// 4350b: one room-task step — the core's answer on the line's list the web
/// handed in, and the list the web laid from it (`wrote`).
fn room_task_step(m: &mut AppModel, name: &str, i: usize, st: &Value, now: i64) {
    let at = format!("house-room-pending {name} step {i} ({})", st["op"]);
    let asked = st["asked"].as_array().cloned().unwrap_or_default();
    let text = |v: &Value| json!(v.to_string());
    let mut ask = |op: &str, args: Map<String, Value>| -> Result<Value, Value> {
        thrown(call(m, op, &args, now, false, &asked)).map(|v| match v {
            Value::String(t) => serde_json::from_str(&t).unwrap(),
            other => other,
        })
    };
    let threw = st["ret"].get("throws").is_some();
    match st["op"].as_str().unwrap() {
        // The web's own writer: it lays the list as given.
        "rtWrite" => {}
        "rtLoad" => {
            let out = ask("roomTasksAsLoaded", Map::from_iter([("queue".into(), text(&st["in"]["queue"]))]));
            answers_as(out, st, &at);
        }
        "rtAdd" => {
            let args = Map::from_iter([("queue".into(), text(&st["in"]["queue"])), ("item".into(), st["in"]["item"].clone())]);
            let out = ask("roomTasksParked", args);
            if threw {
                assert_eq!(out.err(), Some(st["ret"].clone()), "{at}: the core parks where the web threw");
                return;
            }
            let out = out.unwrap_or_else(|e| panic!("{at}: {e}"));
            if st["ret"] == json!("true") {
                assert_eq!(unmarked(&out), unmarked(&st["wrote"]), "{at}: the list laid");
            }
        }
        "rtRemove" => {
            let mut args = Map::from_iter([("queue".into(), text(&st["in"]["queue"]))]);
            for k in ["kind", "key"] {
                if st[k].is_string() {
                    args.insert(k.into(), st[k].clone());
                }
            }
            // The core compares the message as text; the vector file's lists
            // are key-sorted, so the message goes in sorted the same way.
            if let Some(t) = st["msg"].as_str() {
                args.insert("msg".into(), json!(serde_json::from_str::<Value>(t).unwrap().to_string()));
            }
            let out = ask("roomTasksWithout", args);
            if threw {
                assert_eq!(out.err(), Some(st["ret"].clone()), "{at}: the core removes where the web threw");
                return;
            }
            let out = out.unwrap_or_else(|e| panic!("{at}: {e}"));
            assert_eq!(unmarked(&out), unmarked(&st["wrote"]), "{at}: the list laid");
        }
        other => panic!("{at}: no op {other}"),
    }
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
            // 4348: the group-event queue lies in the travelling pot — the web
            // hands each op the line's list (`in.queue`, `in.queues`) and lays
            // the list the core answers (`wrote`); the core writes no store.
            if op.starts_with("ge") && op != "geKey" {
                group_event_step(&mut r.m, &name, i, st, now);
                r.check_after("house-room-pending", &name, i, st);
                continue;
            }
            // 4350b: the room-task queue lies in the pot the same way.
            if matches!(op, "rtLoad" | "rtAdd" | "rtRemove" | "rtWrite") {
                room_task_step(&mut r.m, &name, i, st, now);
                r.check_after("house-room-pending", &name, i, st);
                continue;
            }
            // (core op, writes, arguments)
            let (fun, write, names): (&str, bool, &[&str]) = match op {
                "rtKey" => ("roomTaskPendingKey", false, &["item"]),
                "hUpsert" => ("handleRoomTaskUpsert", true, &["msg", "sender"]),
                "hRemove" => ("handleRoomTaskRemove", true, &["msg", "sender"]),
                "hComment" => ("handleRoomTaskComment", true, &["msg", "sender"]),
                "geKey" => ("groupEventKey", false, &["evt"]),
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
            let asked = st["asked"].as_array().cloned().unwrap_or_default();
            let out = thrown(call(&mut r.m, fun, &args, now, write, &asked));
            assert_eq!(ret_text(out), st["ret"], "house-room-pending {name} step {i} ({op}): answer");
            assert!(st["events"].as_array().unwrap().is_empty(), "house-room-pending {name} step {i} ({op}): events");
            r.check_after("house-room-pending", &name, i, st);
        }
    }
    assert!(steps >= 150, "house-room-pending: {steps} steps");
}
