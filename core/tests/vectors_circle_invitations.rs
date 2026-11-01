//! A circle invitation's records on this device against the web app's
//! vectors (circle-invitations.json, 4012a; writer
//! `scripts/native-shared/vectors/circle-invitations.ts`, written before the
//! web ran them on the core). The store scenarios replay through the JSON
//! face the way the adapters (`group-invite-uncheckable.ts`,
//! `group-invite-status.ts`, `group-invitation-done.ts`) call it: the same
//! answer, the same change events, the same stored texts. The outbox's state
//! is the one the web recorded for the step (`pending`); the predicate of the
//! group store's write answers with the step's `over`, and it is asked of
//! the same groups the web asked.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::viewmodel::{AppModel, Card, CoreError};
use people_rig::*;
use serde_json::{json, Map, Value};

const UNCHECKABLE_EVENT: &str = "aregoland-uncheckable-invites-changed";
const STATUS_EVENT: &str = "aregoland-group-invite-status-changed";
const DONE_EVENT: &str = "aregoland-group-invitations-held-changed";
const PENDING_KEY: &str = "aregoland_group_event_pending_room1";

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-invitations.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// One op of the `roles` part, its rounds answered until nothing is missing
/// (`houseRoles` / `houseRolesAct`); `asked` collects the predicate's groups.
fn call(m: &mut AppModel, st: &Value, op: &str, args: &Map<String, Value>, clock: i64, write: bool, asked: &mut Vec<Value>) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..20 {
        let mut q = args.clone();
        q.insert(if write { "op" } else { "q" }.into(), json!(op));
        q.insert("clock".into(), json!(clock.to_string()));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let v = if write { m.act(Card::House, json!({ "roles": q })) } else { m.query(Card::House, json!({ "roles": q })) }?;
        let Some(need) = v.get("need").filter(|_| v.is_object()).cloned() else { return Ok(v) };
        for n in need.as_array().unwrap() {
            let key = n["key"].as_str().unwrap().to_string();
            // `undefined` crosses as `null`.
            let arg: Value = n["args"][0].as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null);
            let ans = match n["fn"].as_str().unwrap() {
                "pending" => st["pending"].clone(),
                "isOver" => {
                    asked.push(arg.clone());
                    let over: Vec<Value> = serde_json::from_str(st["over"].as_str().unwrap()).unwrap();
                    json!(over.contains(&arg))
                }
                f => panic!("unknown need {f}"),
            };
            answers.insert(key, ans);
        }
    }
    panic!("{op}: still asking");
}

/// A step's member as the adapter hands it: JSON text (absent = `undefined`).
fn put(args: &mut Map<String, Value>, k: &str, v: &Value) {
    if let Some(t) = v.as_str() {
        args.insert(k.into(), json!(t));
    }
}

#[test]
fn circle_invitations_vectors() {
    let doc = doc();
    let mut steps = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let now = st["now"].as_i64().unwrap();
            r.now.store(now, Ordering::SeqCst);
            // The outbox is the web's: its state comes with the status step.
            if st["op"] == "raw" && st["key"] == PENDING_KEY {
                continue;
            }
            if r.common(st) {
                r.check_after("circle-invitations", &name, i, st);
                continue;
            }
            steps += 1;
            let op = st["op"].as_str().unwrap();
            let mut args = Map::new();
            // (function, writes, event, how its answer reads)
            #[derive(PartialEq)]
            enum Says {
                Answer,
                Fired,
                Told,
                Silent,
            }
            let (fun, write, event, says) = match op {
                "uLoad" => ("loadUncheckableInvitations", false, None, Says::Answer),
                "uNote" => {
                    put(&mut args, "senderDeviceId", &st["id"]);
                    // `now = Date.now()`: the adapter hands the default over.
                    match st["at"].as_str() {
                        Some(t) => args.insert("now".into(), json!(t)),
                        None => args.insert("now".into(), json!(now.to_string())),
                    };
                    ("noteUncheckableInvitation", true, Some(UNCHECKABLE_EVENT), Says::Fired)
                }
                "uDrop" => {
                    put(&mut args, "senderDeviceId", &st["id"]);
                    ("dropUncheckableInvitation", true, Some(UNCHECKABLE_EVENT), Says::Told)
                }
                "rNote" => {
                    put(&mut args, "groupId", &st["id"]);
                    put(&mut args, "supplied", &st["supplied"]);
                    ("noteGroupInviteResult", true, Some(STATUS_EVENT), Says::Silent)
                }
                "rDrop" => {
                    put(&mut args, "groupId", &st["id"]);
                    ("dropGroupInviteResult", true, Some(STATUS_EVENT), Says::Silent)
                }
                "status" => {
                    put(&mut args, "groupId", &st["id"]);
                    ("groupInviteStatus", false, None, Says::Answer)
                }
                "dLoad" => ("loadDoneGroupInvitations", false, None, Says::Answer),
                "dNote" => {
                    put(&mut args, "groupId", &st["id"]);
                    ("noteDoneGroupInvitation", true, Some(DONE_EVENT), Says::Told)
                }
                "dClear" => {
                    put(&mut args, "groupId", &st["id"]);
                    ("clearDoneGroupInvitation", true, Some(DONE_EVENT), Says::Silent)
                }
                "dDismiss" => {
                    put(&mut args, "groupId", &st["id"]);
                    ("dismissDoneGroupInvitation", true, Some(DONE_EVENT), Says::Told)
                }
                "dWhere" => ("clearDoneGroupInvitationsWhere", true, Some(DONE_EVENT), Says::Silent),
                other => panic!("circle-invitations: no op {other}"),
            };
            let mut asked = Vec::new();
            let out = thrown(call(&mut r.m, st, fun, &args, now, write, &mut asked));
            let mut events: Vec<String> = Vec::new();
            let got = match says {
                Says::Answer => ret_text(out),
                Says::Fired | Says::Silent => {
                    let fired = match &out {
                        Ok(Value::String(t)) => t == "true",
                        other => panic!("{name} step {i} ({op}): writer answered {other:?}"),
                    };
                    if fired {
                        events.push(event.unwrap().into());
                    }
                    if says == Says::Fired { json!(fired.to_string()) } else { Value::Null }
                }
                Says::Told => {
                    let t: Value = match &out {
                        Ok(Value::String(t)) => serde_json::from_str(t).unwrap(),
                        other => panic!("{name} step {i} ({op}): writer answered {other:?}"),
                    };
                    if t["changed"] == json!(true) {
                        events.push(event.unwrap().into());
                    }
                    json!(t["ret"].to_string())
                }
            };
            assert_eq!(got, st["ret"], "circle-invitations {name} step {i} ({op}): answer");
            let want: Vec<String> = st["events"].as_array().unwrap().iter().map(s).collect();
            assert_eq!(events, want, "circle-invitations {name} step {i} ({op}): events");
            if op == "dWhere" {
                let mut seen: Vec<Value> = Vec::new();
                for a in st["asked"].as_array().unwrap() {
                    if !seen.contains(a) {
                        seen.push(a.clone());
                    }
                }
                assert_eq!(asked, seen, "circle-invitations {name} step {i}: the groups asked over");
            }
            r.check_after("circle-invitations", &name, i, st);
        }
    }
    assert!(steps >= 400, "circle-invitations: {steps} steps");
}
