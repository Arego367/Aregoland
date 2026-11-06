//! Attacks on the house chat's file frames and the attachment records
//! (4014d, `core/src/cards/house/chat_files.rs`). Anyone in a channel's room
//! can drop a file request or a file piece there: for another channel, for
//! someone else, unsealed, oversized, with ids kilobytes long. None of it may
//! pass the door, fill the chunk store past its bound or turn a piece into
//! plain text; a forged provider chain may not carry anything but its
//! position and provider name.

mod people_rig;

use std::time::{Duration, Instant};

use aregoland_core::viewmodel::{AppModel, Card, CoreError};
use people_rig::*;
use serde_json::{json, Map, Value};

const CH: &str = "ch-general";
const ME: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const P: &str = "b1b1b1b1b1b1b1b1b1b1b1b1";

fn call(m: &mut AppModel, op: &str, args: Value, write: bool, direct: &[&str]) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..20 {
        let mut q = Map::new();
        q.insert(if write { "op" } else { "q" }.into(), json!(op));
        q.insert("clock".into(), json!("1793000000000"));
        q.insert("answers".into(), Value::Object(answers.clone()));
        for (k, v) in args.as_object().unwrap() {
            q.insert(k.clone(), json!(v.to_string()));
        }
        let v = if write { m.act(Card::House, json!({ "roles": q })) } else { m.query(Card::House, json!({ "roles": q })) }?;
        let Some(need) = v.get("need").filter(|_| v.is_object()).cloned() else {
            return Ok(match v {
                Value::String(t) => serde_json::from_str(&t).unwrap(),
                other => other,
            });
        };
        for n in need.as_array().unwrap() {
            let a: Value = serde_json::from_str(n["args"][0].as_str().unwrap_or("null")).unwrap();
            let yes = match n["fn"].as_str().unwrap() {
                "direct" => direct.iter().any(|d| a == json!(d)),
                _ => false,
            };
            answers.insert(n["key"].as_str().unwrap().into(), json!(yes));
        }
    }
    panic!("{op}: still asking");
}

fn chunk(o: Value) -> Value {
    let mut c = json!({ "type": "space-chat-file-chunk", "channelId": CH, "msgId": "m-1", "targetId": ME, "senderId": P, "idx": 3, "enc": { "algo": "aes-gcm-v1", "iv": "aXY=", "ct": "Y3Q=" } });
    for (k, v) in o.as_object().unwrap() {
        if v.is_null() {
            c.as_object_mut().unwrap().remove(k);
        } else {
            c[k] = v.clone();
        }
    }
    c
}

fn door(m: &mut AppModel, raw: Value) -> Value {
    call(m, "acceptFileChunk", json!({ "raw": raw, "channelId": CH, "myDeviceId": ME }), false, &[]).unwrap()
}

/// A piece for another channel, for someone else, or with no seal never passes.
#[test]
fn a_foreign_or_unsealed_piece_stays_out() {
    let mut r = rig();
    assert!(door(&mut r.m, chunk(json!({}))).is_object());
    for bad in [json!({ "channelId": "ch-news" }), json!({ "targetId": P }), json!({ "targetId": null }), json!({ "enc": null }),
        json!({ "enc": { "iv": "i" } }), json!({ "enc": "plain text" }), json!({ "type": "space-chat-file-want" }), json!({ "idx": -1 }), json!({ "idx": 1.5 })] {
        assert_eq!(door(&mut r.m, chunk(bad.clone())), Value::Null, "{bad}");
    }
    // A frame claiming plain content alongside a seal keeps only the seal.
    let out = door(&mut r.m, chunk(json!({ "text": "plain", "data": "AAAA", "algo": "none" })));
    assert!(out.get("text").is_none() && out.get("data").is_none(), "{out}");
}

/// The sealed block has a bound, and long ids are refused, in bounded time.
#[test]
fn over_long_pieces_are_refused() {
    let mut r = rig();
    let big = "c".repeat(64 * 1024 + 1);
    assert_eq!(door(&mut r.m, chunk(json!({ "enc": { "iv": "i", "ct": big } }))), Value::Null);
    assert_eq!(door(&mut r.m, chunk(json!({ "enc": null, "mls": { "msg": big } }))), Value::Null);
    for k in ["msgId", "senderId"] {
        assert_eq!(door(&mut r.m, chunk(json!({ k: "x".repeat(257) }))), Value::Null, "{k}");
    }
    let t = Instant::now();
    let mut raw = chunk(json!({}));
    for i in 0..10_000 {
        raw[format!("x{i}")] = json!("payload");
    }
    let out = door(&mut r.m, raw);
    assert!(t.elapsed() < Duration::from_secs(20));
    assert_eq!(out.as_object().unwrap().len(), 7, "{}", out.as_object().unwrap().keys().cloned().collect::<Vec<_>>().join(","));
}

/// A request for another channel or with a forged index is refused.
#[test]
fn a_forged_request_is_refused() {
    let mut r = rig();
    let want = |o: Value| {
        let mut w = json!({ "type": "space-chat-file-want", "channelId": CH, "msgId": "m-1", "fileHash": "h", "fromIdx": 0, "requesterId": P });
        for (k, v) in o.as_object().unwrap() {
            w[k] = v.clone();
        }
        w
    };
    let ok = |r: &mut Rig, w: Value| call(&mut r.m, "acceptFileWant", json!({ "raw": w, "channelId": CH }), false, &[]).unwrap();
    assert!(ok(&mut r, want(json!({}))).is_object());
    for bad in [json!({ "channelId": "ch-news" }), json!({ "fromIdx": -1 }), json!({ "fromIdx": "0" }), json!({ "fromIdx": 9.007_199_254_740_992e15 }), json!({ "fileHash": "" }), json!({ "requesterId": 5 })] {
        assert_eq!(ok(&mut r, want(bad.clone())), Value::Null, "{bad}");
    }
}

/// A forged provider chain carries only position and provider, and only direct ones.
#[test]
fn a_forged_chain_carries_nothing_else() {
    let mut r = rig();
    let folder = json!({ "folderId": "f-1", "secret": "k", "providers": [{ "position": 1, "provider": "s3", "accessKey": "AKIA", "url": "https://evil" }, { "position": 0, "provider": "evil" }] });
    let out = call(&mut r.m, "attachmentChainFrom", json!({ "folder": folder, "storageKey": "room-task-attachments/s/a" }), false, &["s3"]).unwrap();
    assert_eq!(out, json!({ "folderId": "f-1", "candidates": [{ "position": 1, "provider": "s3", "storage_key": "room-task-attachments/s/a", "upload_url": "" }] }));
    let next = call(&mut r.m, "attachmentFolderNext", json!({ "folderId": "f-1", "chain": folder["providers"], "cur": null }), false, &["s3"]).unwrap();
    assert_eq!(next["next"]["providers"], json!([{ "position": 1, "provider": "s3" }]));
}

/// A thousand consents keep the newest 200.
#[test]
fn the_consent_stays_bounded() {
    let mut r = rig();
    for i in 0..1000 {
        call(&mut r.m, "rememberFileConsent", json!({ "channelId": CH, "msgId": format!("m-{i}") }), true, &[]).unwrap();
    }
    let stored: Value = serde_json::from_str(&r.committed("aregoland_space_file_consent").unwrap()).unwrap();
    assert_eq!(stored.as_object().unwrap().len(), 200);
}
