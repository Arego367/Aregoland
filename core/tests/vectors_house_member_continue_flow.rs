//! Card 6's member continue flow rules (5202d,
//! `core/src/cards/house/continue_flow.rs`) against the web app's vectors
//! (house-member-continue-flow.json; writer
//! `scripts/native-shared/vectors/house-member-continue-flow.ts`, written
//! before `space-member-continue.ts` ran them on the core). Replayed here:
//! which own soft block stops a continuation, the founder's sender check and
//! one-copy key, how the server's same-person answer reads, the founder's
//! own continuation and the seat moves as the server's answers lead them
//! (the calls made, the result), the seat moves' outcome, the members told
//! and what the new founder signed anew. The rest of each step (the stores,
//! the signatures) is held byte for byte through the web adapter.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const SP: &str = "space-5202d";
const SO: &str = "space-5202d-other";

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn roles(m: &AppModel, op: &str, args: Value) -> Value {
    let mut q = Map::new();
    q.insert("q".into(), json!(op));
    q.insert("clock".into(), json!("0"));
    for (k, v) in args.as_object().unwrap() {
        q.insert(k.clone(), Value::String(v.to_string()));
    }
    match m.query(Card::House, json!({ "roles": q })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        v => panic!("{op}: no answer text: {v}"),
    }
}

fn text(st: &Value, k: &str) -> Option<Value> {
    st.get(k).and_then(Value::as_str).map(|t| serde_json::from_str(t).unwrap())
}

/// What the server call answers the web (`continueFounderOnServer`), as far as the flow reads it.
fn server_reply(a: &Value) -> Value {
    if a == "offline" {
        return json!({ "ok": false, "error": "network_error" });
    }
    let ok = a["status"].as_u64().is_some_and(|s| (200..300).contains(&s));
    if ok && a["json"]["ok"] == json!(true) && a["json"]["approval"].is_object() {
        return json!({ "ok": true, "approval": a["json"]["approval"] });
    }
    json!({ "ok": false, "error": a["json"]["error"].as_str().unwrap_or("http") })
}

/// The flow of a founder change over the server's answers: the calls made and the result.
fn flow(m: &AppModel, answers: &[Value], can_anchor: bool, hand_over: Option<bool>) -> (usize, &'static str) {
    let mut q = answers.iter();
    let mut next = || server_reply(q.next().unwrap_or(&json!({ "status": 500, "json": {} })));
    let mut calls = 1;
    let mut read = roles(m, "founderServerAnswer", json!({ "answer": next(), "canAnchor": can_anchor }));
    if read == "anchor" {
        calls += 1;
        read = roles(m, "founderServerAnswer", json!({ "answer": next(), "canAnchor": false }));
    }
    match read.as_str().unwrap() {
        "go" if hand_over == Some(true) => (calls, "done"),
        // The hand-over does not hold: the founder's own continuation swings the anchor back.
        "go" => (calls + usize::from(can_anchor), "refused"),
        "unreachable" => (calls, "unreachable"),
        _ => (calls, "refused"),
    }
}

#[test]
fn house_member_continue_flow_vectors() {
    let p = format!("{}/../native/shared/generated/vectors/house-member-continue-flow.json", env!("CARGO_MANIFEST_DIR"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = model();
    let mut n = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        for st in sc["steps"].as_array().unwrap() {
            let rec: Value = serde_json::from_str(st["ret"].as_str().unwrap()).unwrap();
            let want = &rec["ret"];
            let founder_calls = rec["calls"].as_array().map(|c| c.iter().filter(|x| x[0] == "/space-founder-continue").count()).unwrap_or(0);
            match st["op"].as_str().unwrap() {
                "start" => {
                    let blocks = text(st, "blocks").unwrap();
                    if blocks == "down" {
                        assert_eq!(want, "waiting", "{st}");
                    } else {
                        // The step's own clock (`new Date().toISOString()`), minutes after 12:00 on the fixed day.
                        let mins = (st["now"].as_f64().unwrap() - 1_792_584_000_000.0) / 60_000.0;
                        let now = format!("2026-10-21T12:{:02}:00.000Z", mins as u64);
                        let b = roles(&m, "continueOwnBlocked", json!({ "blocks": blocks, "spaceId": SP, "now": now }));
                        assert_eq!(b == json!(true), want == "blocked", "{st}");
                    }
                    n += 1;
                }
                "apply" => {
                    let sender = text(st, "sender").unwrap();
                    let sender = if sender == "M" { json!("@M") } else { sender };
                    let mut msg = json!({ "kind": "space-member-continue", "space_id": SP, "old": { "device_id": "@M" }, "next": { "device_id": "@P" }, "at": 1 });
                    if text(st, "noOld").is_some() {
                        msg.as_object_mut().unwrap().remove("old");
                    }
                    let key = roles(&m, "continueGuardKey", json!({ "msg": msg, "senderDeviceId": sender }));
                    assert_eq!(key == Value::Null, want == "ignored", "{st}");
                    if let Some(v) = text(st, "verify") {
                        if v.is_object() {
                            let ok = v["status"].as_u64().is_some_and(|s| (200..300).contains(&s));
                            let read = roles(&m, "continueVerifyAnswer", json!({ "ok": ok, "data": v["json"] }));
                            let expect = match want.as_str().unwrap() { "applied" => "ok", "refused" => "refused", _ => "unconfirmed" };
                            assert_eq!(read, expect, "{st}");
                        } else {
                            assert_eq!(want, "retry-later", "{st}");
                        }
                    }
                    n += 1;
                }
                "applyTwice" => {
                    let msg = json!({ "kind": "space-member-continue", "space_id": SP, "old": { "device_id": "@M" }, "next": { "device_id": "@P" }, "at": 1 });
                    let a = roles(&m, "continueGuardKey", json!({ "msg": msg, "senderDeviceId": "@M" }));
                    assert_eq!(a, json!(format!("continue|{SP}|@M|@P|1")));
                    assert_eq!(want, &json!(["applied", "ignored"]), "{st}");
                    n += 1;
                }
                "answeredTwice" => {
                    let k = roles(&m, "continuedGuardKey", json!({ "msg": { "kind": "space-member-continued", "space_id": SP, "old_id": "@M", "new_id": "@P", "at": 1 } }));
                    assert_eq!(k, json!(format!("continued|{SP}|@M|@P|1")));
                    assert_eq!(want["both"], json!([true, false]), "{st}");
                    n += 1;
                }
                "founderContinue" if text(st, "server").is_some() => {
                    let answers: Vec<Value> = text(st, "server").unwrap().as_array().unwrap().clone();
                    let hand = text(st, "handOver").and_then(|h| h.as_bool());
                    let (calls, result) = flow(&m, &answers, true, hand);
                    assert_eq!((founder_calls, want["ret"].as_str().unwrap()), (calls, result), "{st}");
                    if result == "done" {
                        let after = &rec["houses"][0];
                        let members: Vec<Value> = after["members"].as_array().unwrap().iter()
                            .map(|r| json!({ "deviceId": r[0], "role": r[1], "roles": [r[1]] })).collect();
                        let to = roles(&m, "founderRosterTo", json!({ "space": { "members": members }, "me": after["founderId"] }));
                        let mut sent: Vec<Value> = rec["sentTo"].as_array().unwrap().clone();
                        sent.dedup();
                        assert_eq!(json!(sent), to, "{st}");
                        let space = json!({ "id": SP, "members": members, "alId": if after["alIdGrant"] == json!(true) { json!("AL-H") } else { Value::Null } });
                        let plan = roles(&m, "founderResignPlan", json!({ "space": space, "me": after["founderId"] }));
                        let signed = rec["signed"].as_array().unwrap();
                        assert_eq!(signed.iter().filter(|s| *s == "space-role-grant").count(), plan["targets"].as_array().unwrap().len(), "{st}");
                        assert_eq!(signed.iter().any(|s| s == "space-al-id"), plan["alIdGrant"] != Value::Null, "{st}");
                        assert!(signed.iter().any(|s| s == "space-fsk"), "{st}");
                    }
                    n += 1;
                }
                "seatHere" if text(st, "server").is_some_and(|s| !s.as_array().unwrap().is_empty()) => {
                    let answers: Vec<Value> = text(st, "server").unwrap().as_array().unwrap().clone();
                    let (calls, result) = flow(&m, &answers, false, text(st, "handOver").and_then(|h| h.as_bool()));
                    assert_eq!((founder_calls, want.as_str().unwrap()), (calls, result), "{st}");
                    n += 1;
                }
                "seatsFrom" => {
                    let server = text(st, "server").unwrap();
                    let hand = text(st, "handOver").and_then(|h| h.as_bool());
                    let results: Vec<Value> = [("Sonnenweg", SP), ("", SO)].iter().map(|(name, id)| {
                        let (_, r) = flow(&m, server[*id].as_array().unwrap(), false, hand);
                        json!({ "name": name, "id": id, "result": r })
                    }).collect();
                    assert_eq!(&roles(&m, "seatMovesOutcome", json!({ "results": results })), want, "{st}");
                    n += 1;
                }
                _ => {}
            }
        }
    }
    assert_eq!(n, 44);
}
