//! Attacks on the house chat's records (4014b,
//! `core/src/cards/house/space_chats.rs`). Anyone allowed into a channel's
//! room can drop any frame there: a real message signed for the channel next
//! door, a real message with a fresh id, one blown up with fields kilobytes
//! long, a sealed payload that is well signed but malformed, or a flood for
//! the buffer of messages whose key has not come yet. None of it may reach
//! another channel's history, be stored twice, fill the store or lock a real
//! message out.

mod people_rig;

use std::time::{Duration, Instant};

use aregoland_core::viewmodel::{AppModel, Card, CoreError};
use people_rig::*;
use serde_json::{json, Map, Value};

const A: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const CH: &str = "ch-general";

fn call(m: &mut AppModel, op: &str, args: Value, write: bool) -> Result<Value, CoreError> {
    let mut q = Map::new();
    q.insert(if write { "op" } else { "q" }.into(), json!(op));
    q.insert("clock".into(), json!("1793000000000"));
    q.insert("answers".into(), json!({}));
    for (k, v) in args.as_object().unwrap() {
        q.insert(k.clone(), json!(v.to_string()));
    }
    let v = if write { m.act(Card::House, json!({ "roles": q })) } else { m.query(Card::House, json!({ "roles": q })) }?;
    Ok(match v {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        other => other,
    })
}

fn msg(o: Value) -> Value {
    let mut m = json!({ "id": "m-1", "channelId": CH, "authorId": A, "authorName": "", "text": "", "timestamp": "2026-11-05T10:00:00.000Z",
        "sig": "c2lnLTE=", "sig2": "c2lnLTI=", "senderPublicKeyJwk": { "kty": "EC" }, "enc": { "algo": "aes-gcm-v1", "iv": "aXY=", "ct": "Y3Q=" } });
    for (k, v) in o.as_object().unwrap() {
        m[k] = v.clone();
    }
    m
}

fn door(m: &mut AppModel, raw: Value, ch: &str) -> Value {
    call(m, "acceptIncomingWire", json!({ "raw": raw, "channelId": ch }), false).unwrap()
}

/// A real message of the channel next door, thrown into this room, never lands here.
#[test]
fn a_neighbours_message_stays_out() {
    let mut r = rig();
    assert!(door(&mut r.m, msg(json!({})), CH).is_object());
    for (claimed, room) in [("ch-news", CH), (CH, "ch-news"), ("", CH), (CH, ""), ("ch-general ", CH), ("CH-GENERAL", CH)] {
        assert_eq!(door(&mut r.m, msg(json!({ "channelId": claimed })), room), Value::Null, "{claimed} into {room}");
    }
    assert_eq!(door(&mut r.m, msg(json!({ "channelId": 5 })), "5"), Value::Null);
    // The back-fill never seals another channel's entry under this channel's key.
    let plan = call(&mut r.m, "backfillPlan", json!({ "msg": msg(json!({ "channelId": "ch-news" })), "channelId": CH, "ownDeviceId": A, "mls": false }), false).unwrap();
    assert_eq!(plan, Value::Null);
}

/// A real signed message with a fresh id is the same message: stored once.
#[test]
fn a_replay_with_a_fresh_id_is_stored_once() {
    let mut r = rig();
    let save = |r: &mut Rig, m: Value| call(&mut r.m, "saveSpaceChatRecord", json!({ "channelId": CH, "msg": m }), true).unwrap();
    assert_eq!(save(&mut r, msg(json!({}))), json!("stored"));
    for i in 0..100 {
        assert_eq!(save(&mut r, msg(json!({ "id": format!("fresh-{i}") }))), json!("duplicate"));
    }
    let list = call(&mut r.m, "loadSpaceChatMessages", json!({ "channelId": CH }), false).unwrap();
    assert_eq!(list.as_array().unwrap().len(), 1);
    // A `sig` without its key is no checked signature: it cannot lock the real message out.
    let mut r = rig();
    assert_eq!(save(&mut r, json!({ "id": "decoy", "channelId": CH, "sig": "c2lnLTE=" })), json!("stored"));
    assert_eq!(save(&mut r, msg(json!({}))), json!("stored"));
}

/// Fields blown up past the budget are refused at the door, never cut.
#[test]
fn over_long_fields_are_refused() {
    let mut r = rig();
    let big = "x".repeat(5 * 1024 * 1024);
    for k in ["authorName", "text", "sig", "id", "timestamp"] {
        assert_eq!(door(&mut r.m, msg(json!({ k: big })), CH), Value::Null, "{k}");
    }
    assert_eq!(door(&mut r.m, msg(json!({ "enc": { "algo": "aes-gcm-v1", "iv": big, "ct": "c" } })), CH), Value::Null);
    assert_eq!(door(&mut r.m, msg(json!({ "senderPublicKeyJwk": { "k": big } })), CH), Value::Null);
    // Fields outside the allowlist do not travel, whatever their size.
    let mut m = msg(json!({ "junk": big }));
    for i in 0..10_000 {
        m[format!("x{i}")] = json!("payload");
    }
    let t = Instant::now();
    let kept = door(&mut r.m, m, CH);
    assert!(t.elapsed() < Duration::from_secs(20), "took {:?}", t.elapsed());
    assert_eq!(kept.as_object().unwrap().len(), 10, "{}", kept.as_object().unwrap().keys().cloned().collect::<Vec<_>>().join(","));
    // The sealed block counts against its own 90 MB, and not one character more.
    let at = |n: usize| json!({ "algo": "aes-gcm-v1", "iv": "i", "ct": "c".repeat(n) });
    assert!(door(&mut r.m, msg(json!({ "enc": at(90 * 1024 * 1024) })), CH).is_object());
    assert_eq!(door(&mut r.m, msg(json!({ "enc": at(90 * 1024 * 1024 + 1) })), CH), Value::Null);
}

/// A well signed but malformed payload is refused whole, never coerced.
#[test]
fn a_malformed_payload_is_refused() {
    let mut r = rig();
    let apply = |r: &mut Rig, p: Value| call(&mut r.m, "applyDecryptedContent", json!({ "msg": msg(json!({})), "payload": p }), false).unwrap();
    for p in [
        json!({ "text": "a", "type": "text/html" }), json!({ "text": "a", "fileSize": -1 }), json!({ "text": "a", "fileSize": 1.5 }),
        json!({ "text": "a", "mentions": vec![A; 501] }), json!({ "text": "a", "fileHash": "h" }), json!({ "text": ["a"] }),
        json!({ "text": "a", "authorName": "n".repeat(1025) }), json!({ "text": "a", "fileHash": "h".repeat(257), "fileSize": 1 }), json!("text"),
    ] {
        assert!(apply(&mut r, p.clone()).get("invalid").is_some(), "{p}");
    }
    // A payload cannot claim another author, another channel or a signature.
    let out = apply(&mut r, json!({ "text": "hi", "authorId": "forged", "channelId": "ch-news", "sig": "forged", "mediaId": "x" }));
    let m = &out["msg"];
    assert_eq!((m["authorId"].clone(), m["channelId"].clone(), m["sig"].clone()), (json!(A), json!(CH), json!("c2lnLTE=")));
    assert!(m.get("mediaId").is_none());
}

/// A flood for the pending buffer stays inside 512 KiB, and one huge message pushes nothing out.
#[test]
fn the_pending_buffer_stays_bounded() {
    let mut r = rig();
    let add = |r: &mut Rig, m: Value| call(&mut r.m, "addPendingDecryptRecord", json!({ "channelId": CH, "msg": m }), true).unwrap();
    assert_eq!(add(&mut r, msg(json!({ "id": "first" }))), json!({ "held": true, "unsaved": false }));
    let huge = json!({ "algo": "aes-gcm-v1", "iv": "i", "ct": "c".repeat(600 * 1024) });
    assert_eq!(add(&mut r, msg(json!({ "id": "huge", "enc": huge }))), json!({ "held": false, "unsaved": false }));
    let t = Instant::now();
    for i in 0..1_500 {
        add(&mut r, msg(json!({ "id": format!("f-{i}"), "enc": { "algo": "aes-gcm-v1", "iv": "i", "ct": "c".repeat(400) } })));
    }
    assert!(t.elapsed() < Duration::from_secs(120), "took {:?}", t.elapsed());
    // The budget counts each entry's JSON (as the web does); the blob adds a
    // comma per entry and the channel's key.
    let list = call(&mut r.m, "loadPendingDecrypt", json!({ "channelId": CH }), false).unwrap();
    let entries: usize = list.as_array().unwrap().iter().map(|m| units(&m.to_string())).sum();
    assert!(entries <= 512 * 1024, "{entries}");
    let t = Instant::now();
    for i in 0..20 {
        add(&mut r, msg(json!({ "id": format!("g-{i}"), "enc": { "algo": "aes-gcm-v1", "iv": "i", "ct": "c".repeat(400) } })));
    }
    eprintln!("one add on a full buffer: {:?}", t.elapsed() / 20);
    let ids: Vec<&str> = list.as_array().unwrap().iter().map(|m| m["id"].as_str().unwrap()).collect();
    // The oldest went first; the newest stays.
    assert!(!ids.contains(&"first") && ids.last() == Some(&"f-1499"), "{} entries", ids.len());
    let list = call(&mut r.m, "loadPendingDecrypt", json!({ "channelId": CH }), false).unwrap();
    assert_eq!(list.as_array().unwrap().last().unwrap()["id"], json!("g-19"));
    // The same id a hundred times is one entry.
    let mut r = rig();
    for _ in 0..100 {
        add(&mut r, msg(json!({})));
    }
    assert_eq!(call(&mut r.m, "loadPendingDecrypt", json!({ "channelId": CH }), false).unwrap().as_array().unwrap().len(), 1);
}

/// An unreadable history is never overwritten when its copy cannot be kept.
#[test]
fn an_unreadable_history_is_not_overwritten() {
    let mut r = rig();
    r.raw("aregoland_space_chats", &json!("{kaputt"));
    r.store.full.store(true, std::sync::atomic::Ordering::SeqCst);
    assert_eq!(call(&mut r.m, "saveSpaceChatRecord", json!({ "channelId": CH, "msg": msg(json!({})) }), true).unwrap(), json!("unsaved"));
    assert_eq!(r.committed("aregoland_space_chats").as_deref(), Some("{kaputt"));
    r.store.full.store(false, std::sync::atomic::Ordering::SeqCst);
    r.store.shelf.lock().unwrap().clear();
    assert_eq!(call(&mut r.m, "saveSpaceChatRecord", json!({ "channelId": CH, "msg": msg(json!({})) }), true).unwrap(), json!("stored"));
    assert_eq!(r.committed("aregoland_space_chats_unreadable").as_deref(), Some("{kaputt"));
}

/// Only a writing member may park a message; a signed one still has its key checked.
#[test]
fn only_a_writer_is_parked() {
    let mut r = rig();
    let adm = |r: &mut Rig, m: Value, outsider: bool, roles: Value, write: Value| {
        call(&mut r.m, "pendingAdmissionFrom", json!({ "msg": m, "outsider": outsider, "authorRoles": roles, "channel": { "writeRoles": write } }), false).unwrap()
    };
    assert_eq!(adm(&mut r, msg(json!({})), true, json!(["admin"]), json!(["admin"])), json!("not-member"));
    assert_eq!(adm(&mut r, msg(json!({})), false, json!(["guest"]), json!(["member"])), json!("not-writer"));
    assert_eq!(adm(&mut r, msg(json!({})), false, json!([]), json!(["member"])), json!("not-writer"));
    assert_eq!(adm(&mut r, msg(json!({})), false, json!(["member"]), json!([])), json!("not-writer"));
    assert_eq!(adm(&mut r, msg(json!({})), false, json!(["member"]), json!(["member"])), json!("check-key"));
    assert_eq!(adm(&mut r, msg(json!({ "sig": "" })), false, json!(["member"]), json!(["member"])), json!("admit"));
}
