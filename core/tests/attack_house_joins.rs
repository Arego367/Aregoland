//! Attacks on card 6's join calls (4009b, `core/src/cards/house/server/joins.rs`
//! and `pending.rs`): what a forged or broken server answer, a hostile list
//! row, a stuffed store or a stale question can make the core do.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const AT: i64 = 1_792_584_000_000;
const ME: &str = "1fb21870d61a349ff2c0b1d3";
const FOUNDER: &str = "2ac31981e72b45a003d1c2e4";
const DAY: i64 = 24 * 60 * 60 * 1000;

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::default());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| AT) };
    (AppModel::new(cx), store)
}

fn t(v: Value) -> Value {
    Value::String(v.to_string())
}

/// One op until it answers; `web` answers each need (`fn`, args as values).
/// Returns the answer and every need in the order asked.
fn ask(m: &mut AppModel, op: &str, args: Value, act: bool, mut web: impl FnMut(&str, &[Value]) -> Value) -> (Result<Value, String>, Vec<(String, Vec<Value>)>) {
    let mut seen = vec![];
    let mut answers = Map::new();
    let mut base = args.as_object().unwrap().clone();
    base.insert("at".into(), json!(AT.to_string()));
    base.insert("key".into(), json!(r#"{"kty":"EC","crv":"P-256","x":"x","y":"y"}"#));
    for _ in 0..32 {
        let mut q = base.clone();
        q.insert("q".into(), json!(op));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let done = match m.query(Card::House, json!({ "server": q })) {
            Ok(d) => d,
            Err(e) => return (Err(format!("{e:?}")), seen),
        };
        match done.get("need") {
            Some(need) if done.is_object() => {
                for n in need.as_array().unwrap() {
                    let f = n["fn"].as_str().unwrap().to_string();
                    let a: Vec<Value> = n["args"].as_array().unwrap().iter().map(|x| x.as_str().map(|s| serde_json::from_str(s).expect("a need argument is JSON text")).unwrap_or(Value::Null)).collect();
                    let v = web(&f, &a);
                    seen.push((f, a));
                    answers.insert(n["key"].as_str().unwrap().into(), v);
                }
            }
            _ if act => {
                let mut q = base.clone();
                q.insert("op".into(), json!(op));
                q.insert("answers".into(), Value::Object(answers));
                return (m.act(Card::House, json!({ "server": q })).map_err(|e| format!("{e:?}")), seen);
            }
            _ => return (Ok(done), seen),
        }
    }
    panic!("{op}: still asking")
}

fn reply(status: u16, body: Value) -> Value {
    json!({ "status": status, "text": body.to_string() })
}

/// A web that signs anything, seals to a marker, answers every request with
/// `server`, knows no dead house and no AL-ID.
fn web_of(server: Value) -> impl FnMut(&str, &[Value]) -> Value {
    move |f, a| match f {
        "sign" => json!("c2lnbmF0dXJl"),
        "fetch" => server.clone(),
        "dead" => json!(false),
        "sealFor" => json!(format!("enc:pw1:{}", a[0].as_str().unwrap_or("?"))),
        "nodeSealed" => json!([]),
        "learnKey" => json!(true),
        _ => Value::Null,
    }
}

fn answer(r: Result<Value, String>) -> Value {
    serde_json::from_str(r.unwrap().as_str().expect("JSON text")).unwrap()
}

/// The bodies of every request the core asked to send.
fn bodies(seen: &[(String, Vec<Value>)]) -> Vec<Value> {
    seen.iter()
        .filter(|(f, _)| f == "fetch")
        .map(|(_, a)| {
            let req: Value = serde_json::from_str(a[0].as_str().unwrap()).unwrap();
            req["body"].as_str().map(|b| serde_json::from_str(b).unwrap()).unwrap_or(Value::Null)
        })
        .collect()
}

fn request(name: &str) -> Value {
    json!({ "user_id": ME, "user_name": name, "space_id": "s1", "gruender_id": FOUNDER })
}

#[test]
fn the_level_refusal_is_never_named() {
    // R4: „too young" falls into the one refusal that says nothing about the person.
    let (mut m, _) = rig();
    for body in [json!({ "error": "fsk_zu_niedrig" }), json!({ "error": "fsk_zu_niedrig", "level": 16 }), json!({})] {
        let (r, _) = ask(&mut m, "sendJoinRequest", json!({ "data": t(request("Mia")) }), false, web_of(reply(403, body.clone())));
        assert_eq!(answer(r), json!({ "ok": false, "reason": "declined" }), "{body}");
    }
}

#[test]
fn the_name_never_travels_in_clear() {
    let (mut m, _) = rig();
    // Asked by name: the body's `user_name` is empty, the name only sealed.
    let (r, seen) = ask(&mut m, "sendJoinRequest", json!({ "data": t(request("Mia Muster")) }), false, web_of(reply(200, json!({}))));
    assert_eq!(answer(r), json!({ "ok": true }));
    let body = &bodies(&seen)[0];
    assert_eq!(body["user_name"], json!(""));
    assert!(!body.to_string().contains("Mia"), "the name leaked: {body}");
    // A founder's refusal carries no house name, an approval none in clear.
    for action in ["reject", "approve"] {
        let data = json!({ "user_id": ME, "space_id": "s1", "gruender_id": FOUNDER, "action": action, "space_name": "Geheimhaus", "gruender_name": "Gründerin", "space_description": "Text" });
        let (_, seen) = ask(&mut m, "respondJoinRequest", json!({ "data": t(data) }), false, web_of(reply(200, json!({}))));
        let body = &bodies(&seen)[0];
        for word in ["Geheimhaus", "Gründerin", "Text"] {
            assert!(!body.to_string().contains(word), "{action}: {word} leaked: {body}");
        }
        assert_eq!(body.get("sealed").is_some(), action == "approve", "{action}");
    }
}

#[test]
fn a_closed_house_asks_and_sends_nothing() {
    let (mut m, _) = rig();
    let (r, seen) = ask(&mut m, "sendJoinRequest", json!({ "data": t(request("Mia")) }), false, |f, _| match f {
        "dead" => json!(true),
        f => panic!("asked {f} for a closed house"),
    });
    assert_eq!(answer(r), json!({ "ok": false, "reason": "space_closed" }));
    assert_eq!(seen.len(), 1);
}

#[test]
fn a_key_that_is_not_its_rows_teaches_nothing_more() {
    // Its seal certificate is never handed on when the key did not self-certify (2952c).
    let (mut m, _) = rig();
    let rows = json!({ "requests": [{ "user_id": ME, "user_public_key_jwk": { "kty": "EC" }, "user_seal_cert": { "at": 1 } }] });
    let (r, seen) = ask(&mut m, "fetchJoinRequests", json!({ "gruenderId": t(json!(FOUNDER)) }), false, |f, _| match f {
        "sign" => json!("c2ln"),
        "fetch" => reply(200, rows.clone()),
        "learnKey" => json!(false),
        f => panic!("asked {f} after a key that is not the row's"),
    });
    assert_eq!(answer(r).as_array().unwrap().len(), 1);
    assert!(seen.iter().all(|(f, _)| f != "learnSealCert"));
}

#[test]
fn an_opened_name_cannot_stretch_the_list() {
    // 1101a: the AL-ID capped at 64 units after trimming; a foreign kind or grade is not taken.
    let (mut m, _) = rig();
    for (al, kept) in [(format!("  {}  ", "B".repeat(64)), Some("B".repeat(64))), ("A".repeat(65), None), ("   ".into(), None)] {
        let rows = json!({ "requests": [{ "user_id": ME, "user_name": "", "sealed": "enc:pw1:x" }] });
        let plain = json!({ "displayName": "Mia", "name_kind": "admin", "name_verification": "staat", "al_id": al }).to_string();
        let (r, _) = ask(&mut m, "fetchJoinRequests", json!({ "gruenderId": t(json!(FOUNDER)), "opening": t(json!(true)) }), false, |f, _| match f {
            "sign" => json!("c2ln"),
            "fetch" => reply(200, rows.clone()),
            "open" => json!(plain),
            f => panic!("asked {f}"),
        });
        let row = &answer(r)[0];
        assert_eq!(row.get("al_id").and_then(Value::as_str), kept.as_deref(), "{al:?}");
        assert!(row.get("name_kind").is_none() && row.get("name_verification").is_none(), "{row}");
        assert_eq!(row["user_name"], json!("Mia"));
    }
}

#[test]
fn a_forged_waiting_answer_is_dropped() {
    let (mut m, _) = rig();
    let responses = json!([
        { "space_id": "", "action": "approve", "gruender_id": FOUNDER },
        { "space_id": "x", "action": "approve!", "gruender_id": FOUNDER },
        { "space_id": "y", "action": "approve", "gruender_id": 5 },
        { "space_id": "z", "action": "reject", "gruender_id": FOUNDER, "sealed": { "a": 1 } },
        { "space_id": "ok", "action": "reject", "gruender_id": FOUNDER },
        null, 7, "approve"
    ]);
    let (r, _) = ask(&mut m, "fetchOwnJoinRequests", json!({ "userId": t(json!(ME)) }), false, web_of(reply(200, json!({ "space_ids": ["a", { "x": 1 }, 3], "responses": responses }))));
    assert_eq!(answer(r), json!({ "openIds": ["a"], "responses": [{ "space_id": "ok", "action": "reject", "gruender_id": FOUNDER }] }));
}

#[test]
fn the_reconcile_never_removes_a_mark() {
    // 1157: the mark is the proof that this device asked — the server's silence stamps, never deletes.
    let (mut m, store) = rig();
    let marks = json!([{ "space_id": "a", "space_name": "A", "gruender_id": FOUNDER, "sent_at": "x" }, { "space_id": "b", "space_name": "B", "gruender_id": FOUNDER, "sent_at": "x" }]);
    store.put(&keys::AREGOLAND_PENDING_JOIN_REQUESTS, marks.to_string().as_bytes()).unwrap();
    let (r, _) = ask(&mut m, "reconcilePendingRequests", json!({ "userId": t(json!(ME)) }), true, web_of(reply(200, json!({ "space_ids": [] }))));
    let after = answer(r);
    assert_eq!(after.as_array().unwrap().len(), 2);
    assert!(after.as_array().unwrap().iter().all(|x| x["closed_at"] == json!("2026-10-21T12:00:00.000Z")), "{after}");
    let stored: Value = serde_json::from_slice(&store.get_committed(&keys::AREGOLAND_PENDING_JOIN_REQUESTS).unwrap().unwrap()).unwrap();
    assert_eq!(stored, after);
    // A server that could not be asked changes nothing at all.
    let (m2, store2) = rig();
    let mut m2 = m2;
    store2.put(&keys::AREGOLAND_PENDING_JOIN_REQUESTS, marks.to_string().as_bytes()).unwrap();
    let (r, _) = ask(&mut m2, "reconcilePendingRequests", json!({ "userId": t(json!(ME)) }), true, web_of(Value::Null));
    assert_eq!(r.unwrap(), Value::String("null".into()));
    assert_eq!(store2.get_committed(&keys::AREGOLAND_PENDING_JOIN_REQUESTS).unwrap().unwrap(), marks.to_string().into_bytes());
}

#[test]
fn the_held_answers_stay_bounded() {
    // At most eight, none older than thirty days, one per house — a flood of held answers costs nothing.
    let (mut m, store) = rig();
    for i in 0..40 {
        let msg = json!({ "gruender_id": FOUNDER, "i": i });
        let (r, _) = ask(&mut m, "holdJoinResponse", json!({ "spaceId": t(json!(format!("h{}", i % 12))), "msg": t(msg) }), true, web_of(Value::Null));
        r.unwrap();
    }
    let held: Value = serde_json::from_slice(&store.get_committed(&keys::AREGOLAND_HELD_JOIN_RESPONSES).unwrap().unwrap()).unwrap();
    let list = held.as_array().unwrap();
    assert_eq!(list.len(), 8);
    let mut ids: Vec<&str> = list.iter().map(|h| h["space_id"].as_str().unwrap()).collect();
    ids.dedup();
    assert_eq!(ids.len(), 8, "one per house");
    // An answer held 31 days ago is gone at the next read, and nothing a stranger stored counts.
    let old = json!([{ "space_id": "old", "held_at": AT - 31 * DAY, "msg": { "gruender_id": FOUNDER } }, { "space_id": "s", "held_at": "1", "msg": {} }, { "space_id": "__proto__", "held_at": AT, "msg": { "gruender_id": "x" } }]);
    store.put(&keys::AREGOLAND_HELD_JOIN_RESPONSES, old.to_string().as_bytes()).unwrap();
    for (id, want) in [("old", json!("")), ("s", json!("")), ("__proto__", json!("x"))] {
        let (r, _) = ask(&mut m, "peekHeldJoinResponseFounder", json!({ "spaceId": t(json!(id)) }), false, web_of(Value::Null));
        assert_eq!(answer(r), want, "{id}");
    }
}

#[test]
fn a_question_writes_nothing() {
    let (mut m, store) = rig();
    let msg = json!({ "gruender_id": FOUNDER });
    for (op, args) in [
        ("holdJoinResponse", json!({ "spaceId": t(json!("s1")), "msg": t(msg.clone()) })),
        ("savePendingRequest", json!({ "req": t(json!({ "space_id": "s1" })) })),
        ("takeHeldJoinResponse", json!({ "spaceId": t(json!("s1")) })),
    ] {
        let (r, _) = ask(&mut m, op, args, false, web_of(Value::Null));
        r.unwrap();
    }
    assert!(store.get_committed(&keys::AREGOLAND_HELD_JOIN_RESPONSES).unwrap().is_none());
    assert!(store.get_committed(&keys::AREGOLAND_PENDING_JOIN_REQUESTS).unwrap().is_none());
}

#[test]
fn no_request_leaves_while_a_question_is_open() {
    // The seal, the signature, the bundle, the node copies: one at a time, the request last.
    let (mut m, _) = rig();
    let mut order = vec![];
    let (r, _) = ask(&mut m, "sendJoinRequest", json!({ "data": t(request("Mia")) }), false, |f, a| {
        order.push(f.to_string());
        match f {
            "dead" => json!(false),
            "ownAlId" => json!("AL-P-1"),
            "sealFor" => json!(format!("enc:pw1:{}", a[0])),
            "sign" => json!("c2ln"),
            "nodeSealed" => json!([{ "node_id": "n", "sealed": "s" }]),
            "fetch" => reply(200, json!({})),
            _ => Value::Null,
        }
    });
    assert_eq!(answer(r), json!({ "ok": true }));
    assert_eq!(order, ["dead", "ownAlId", "sealFor", "sign", "ownBundle", "ownSealCert", "nodeSealed", "fetch"]);
}

#[test]
fn random_answers_never_break_a_call() {
    let ops = [
        ("sendJoinRequest", json!({ "data": t(request("Mia")) })),
        ("fetchJoinRequests", json!({ "gruenderId": t(json!(FOUNDER)), "opening": t(json!(true)) })),
        ("respondJoinRequest", json!({ "data": t(json!({ "user_id": ME, "space_id": "s1", "gruender_id": FOUNDER, "action": "approve" })) })),
        ("fetchOwnJoinRequests", json!({ "userId": t(json!(ME)) })),
        ("ackJoinResponse", json!({ "userId": t(json!(ME)), "spaceId": t(json!("s1")) })),
    ];
    let texts = ["", "null", "5", "\"x\"", "[]", "{}", "{\"error\":\"space_banned\",\"banned_until\":7}", "{\"requests\":\"abc\"}", "{\"requests\":[null]}", "{\"requests\":[1,\"x\",[]]}",
        "{\"requests\":[{\"user_id\":5,\"user_public_key_jwk\":[],\"sealed\":\"enc:pw1:a\"}]}", "{\"space_ids\":{},\"responses\":[{}]}", "{\"requests\":{\"length\":3}}", "<html>"];
    let opened = ["null", "5", "\"x\"", "{\"al_id\":[1]}", "{\"displayName\":{}}", "kein json"];
    let statuses = [0u16, 200, 204, 299, 400, 401, 403, 404, 409, 500];
    let mut seed: u64 = 0x4009b;
    let mut next = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };
    let (mut m, _) = rig();
    for _ in 0..600 {
        let (op, args) = &ops[(next() % ops.len() as u64) as usize];
        let status = statuses[(next() % statuses.len() as u64) as usize];
        let text = texts[(next() % texts.len() as u64) as usize];
        let open = opened[(next() % opened.len() as u64) as usize];
        let server = if next() % 9 == 0 { Value::Null } else { json!({ "status": status, "text": text }) };
        let (r, _) = ask(&mut m, op, args.clone(), false, |f, a| match f {
            "open" => json!(open),
            f => web_of(server.clone())(f, a),
        });
        let v = r.unwrap_or_else(|e| panic!("{op} on {server}: {e}"));
        assert!(v.is_string(), "{op} on {server}: {v}");
    }
}
