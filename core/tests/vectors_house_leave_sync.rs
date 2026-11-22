//! Card 6's leave sync rules (5202c, `core/src/cards/house/leave_sync.rs`)
//! against the web app's vectors (house-leave-sync.json; writer
//! `scripts/native-shared/vectors/house-leave-sync.ts`, written before
//! `space-leave-sync.ts` ran them on the core). Replayed here exactly: the
//! carried copy's receipt, who posts a parked request (the own ids as the
//! step's device held them), the send clock the timers were armed with, a
//! death's first check, the applier's one answer a minute, its role and the
//! members the new roster went to. The carries, drops and the roster key
//! order (they lean on the delivery queue and WebCrypto) are held byte for
//! byte through the web adapter; their rules are asserted in
//! `attack_house_leave_sync.rs`.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const S: &str = "space-5202-leave";

fn model(pending: Option<&Value>) -> AppModel {
    let store = Arc::new(MemoryStore::default());
    if let Some(p) = pending {
        store.put(&LocalKey::known("aregoland_space_leave_pending").unwrap(), p.to_string().as_bytes()).unwrap();
    }
    AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

/// One roles op as the adapter asks it (every argument JSON text).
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

/// A person's letter as the record names its id.
fn at(v: &Value) -> Value {
    match v.as_str() {
        Some(s) if s.len() <= 2 && s.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit()) && s != "S9" => json!(format!("@{s}")),
        _ => v.clone(),
    }
}

#[test]
fn house_leave_sync_vectors() {
    let p = format!("{}/../native/shared/generated/vectors/house-leave-sync.json", env!("CARGO_MANIFEST_DIR"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = model(None);
    let timing = roles(&m, "leaveTiming", json!({}));
    let mut n = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        // The step's device: me, and the further identities it holds.
        let mut me: Option<String> = None;
        let mut further: Vec<String> = Vec::new();
        let mut last_done: Map<String, Value> = Map::new();
        let mut pending_before: Value = json!([]);
        for st in sc["steps"].as_array().unwrap() {
            let rec: Value = serde_json::from_str(st["ret"].as_str().unwrap()).unwrap();
            let want = &rec["ret"];
            match st["op"].as_str().unwrap() {
                "dev" => {
                    me = text(st, "who").and_then(|w| w.as_str().map(|s| format!("@{s}")));
                    further.clear();
                }
                "further" => further.push(at(&text(st, "who").unwrap()).as_str().unwrap().to_string()),
                "receipt" => {
                    let mut a = json!({ "spaceId": text(st, "spaceId").unwrap() });
                    if let Some(l) = text(st, "leftAt") {
                        a["leftAt"] = l;
                    }
                    assert_eq!(&roles(&m, "leaveCarryReceipt", a), want, "{st}");
                    n += 1;
                }
                "poster" => {
                    let from = at(&text(st, "from").unwrap());
                    let devices = text(st, "memberDevices").map(|d| json!(d.as_array().unwrap().iter().map(at).collect::<Vec<_>>()));
                    let mine = |x: &Value| x.as_str().is_some_and(|s| !s.is_empty() && (me.as_deref() == Some(s) || further.iter().any(|f| f == s)));
                    let mut ids = vec![from.clone()];
                    ids.extend(devices.as_ref().map(|d| d.as_array().unwrap().clone()).unwrap_or_default());
                    let own: Vec<Value> = ids.into_iter().filter(mine).collect();
                    let mut a = json!({ "from": from, "fromToken": false, "own": own });
                    if let Some(d) = devices {
                        a["memberDevices"] = d;
                    }
                    assert_eq!(&roles(&m, "leavePoster", a), want, "{st}");
                    n += 1;
                }
                "resends" if rec["posts"] == json!([]) => {
                    // No request parked: exactly the early tries and the interval.
                    let mut armed: Vec<Value> = timing["earlyRetriesMs"].as_array().unwrap().iter().map(|ms| json!(["timeout", ms])).collect();
                    armed.push(json!(["interval", timing["resendIntervalMs"]]));
                    assert_eq!(rec["timers"], json!(armed), "{st}");
                    n += 1;
                }
                "send" if st["now"].as_f64() == Some(1_792_584_060_000.0) => {
                    // One bound per post, the core's.
                    assert_eq!(rec["timers"], json!([["timeout", timing["postTimeoutMs"]], ["timeout", timing["postTimeoutMs"]]]), "{st}");
                    n += 1;
                }
                "death" => {
                    let parked: Vec<Value> = pending_before.as_array().unwrap().iter().map(|p| json!({ "spaceId": p[0], "leave": { "founder_id": "@F" } })).collect();
                    let dm = model(Some(&json!(parked)));
                    let mut msg = json!({ "kind": "space-death" });
                    if text(st, "noMsgSpace").is_none() {
                        msg["space_id"] = text(st, "space").unwrap();
                    }
                    let first = roles(&dm, "leaveDeathFor", json!({ "msg": msg, "envelopeSpaceId": text(st, "envelope").unwrap() }));
                    let genuine = text(st, "signer") == Some(json!("F"));
                    let ended = want["ended"].as_bool().unwrap();
                    assert_eq!(ended, first != Value::Null && genuine, "{st}");
                    if first != Value::Null {
                        assert_eq!(first["founderId"], json!("@F"), "{st}");
                    }
                    n += 1;
                }
                "apply" => {
                    let kind = text(st, "decision").unwrap();
                    let sender = at(&text(st, "sender").unwrap());
                    let now = st["now"].as_f64().unwrap();
                    if kind != json!("ignored") {
                        let key = format!("{}|{S}", sender.as_str().unwrap());
                        let leave = json!({ "space_id": S, "member_id": "@G", "left_at": 1_792_584_000_000u64 });
                        let mut a = json!({ "leave": leave, "now": now });
                        if let Some(prev) = last_done.get(&key) {
                            a["prev"] = prev.clone();
                        }
                        let done = roles(&m, "leaveDoneAnswer", a);
                        if done == Value::Null {
                            assert_eq!(rec["answers"], json!([]), "{st}");
                        } else {
                            last_done.insert(key, json!(now));
                            assert_eq!(rec["answers"], json!([[sender, done]]), "{st}");
                        }
                    }
                    if kind == json!("apply") {
                        let me = me.clone().unwrap();
                        let row = |id: &str, role: Option<&str>| {
                            let mut r = json!({ "deviceId": id, "displayName": "N", "roles": [role.unwrap_or("member")], "joinedAt": "2026-10-01T10:00:00.000Z" });
                            if let Some(role) = role {
                                r["role"] = json!(role);
                            }
                            r
                        };
                        let mut members = vec![row("@F", Some("founder")), row("@A", Some("admin")), row("@O", Some("member"))];
                        for e in text(st, "extra").map(|e| e.as_array().unwrap().clone()).unwrap_or_default() {
                            match e.as_str().unwrap() {
                                "aregoland" => members.push(row("aregoland", Some("member"))),
                                "nodev" => members.push(row("", Some("member"))),
                                "F2row" => {
                                    let mut r = row("@F2", Some("member"));
                                    r["memberDevices"] = json!({ "devices": [{ "deviceId": "@F" }] });
                                    members.push(r);
                                }
                                other => panic!("no extra {other}"),
                            }
                        }
                        let my_row = match text(st, "myRow").as_ref().and_then(Value::as_str) {
                            Some("none") => Value::Null,
                            Some("Arole") => row("@A", None),
                            _ => members.iter().find(|r| r["deviceId"] == json!(me)).cloned().unwrap_or(Value::Null),
                        };
                        let after = roles(&m, "leaveAfterApplied", json!({
                            "updated": { "id": S, "members": members }, "me": me, "founderDevice": me == "@F", "myRow": my_row,
                        }));
                        assert_eq!(rec["bumps"][0]["role"], after["myRole"], "{st}");
                        // Each roster send builds its payload twice (the state and the node's copy).
                        let mut sent: Vec<Value> = rec["rosterTo"].as_array().unwrap().clone();
                        sent.dedup();
                        assert_eq!(json!(sent), after["rosterTo"], "{st}");
                    }
                    n += 1;
                }
                _ => {}
            }
            pending_before = rec["pending"].clone();
        }
    }
    assert_eq!(n, 41);
}
