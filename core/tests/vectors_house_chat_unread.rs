//! House chat unread mark and the report message, slice c, against the web
//! app's vectors (house-chat-unread.json, 4014c; writer
//! `scripts/native-shared/vectors/house-chat-unread.ts`, written before the
//! web ran them on the core). The scenarios replay through the JSON face the
//! way `space-chat-unread.ts` and `space-report-send.ts` call it — the same
//! answers and the same stored texts. Every time in the file names its zone,
//! so `Date.parse` beyond ISO is answered here as the web answers it for
//! those forms (RFC 1123 GMT, a date alone in UTC) or not at all.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::viewmodel::{AppModel, Card, CoreError};
use people_rig::*;
use serde_json::{json, Map, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-chat-unread.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// `Date.parse` of the non-ISO forms the file uses.
fn date_parse(t: &str) -> Value {
    match t {
        "Wed, 21 Oct 2026 12:30:00 GMT" => json!(1_792_585_800_000i64),
        "2026-10-21" => json!(1_792_540_800_000i64),
        _ => Value::Null,
    }
}

fn call(m: &mut AppModel, op: &str, args: &Map<String, Value>, clock: i64, write: bool) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..20 {
        let mut q = args.clone();
        q.insert(if write { "op" } else { "q" }.into(), json!(op));
        q.insert("clock".into(), json!(clock.to_string()));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let v = if write { m.act(Card::House, json!({ "roles": q })) } else { m.query(Card::House, json!({ "roles": q })) }?;
        let Some(need) = v.get("need").filter(|_| v.is_object()).cloned() else { return Ok(v) };
        for n in need.as_array().unwrap() {
            assert_eq!(n["fn"], "dateParse", "{op} asks {}", n["fn"]);
            let t: String = serde_json::from_str(n["args"][0].as_str().unwrap()).unwrap();
            answers.insert(n["key"].as_str().unwrap().into(), date_parse(&t));
        }
    }
    panic!("{op}: still asking");
}

#[test]
fn house_chat_unread_vectors() {
    let doc = doc();
    let mut steps = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let now = st["now"].as_i64().unwrap();
            r.now.store(now, Ordering::SeqCst);
            if r.common(st) {
                r.check_after("house-chat-unread", &name, i, st);
                continue;
            }
            steps += 1;
            let op = st["op"].as_str().unwrap();
            let (fun, write, names): (&str, bool, &[&str]) = match op {
                "mark" => ("markChannelRead", true, &["channelId", "upTo"]),
                "readAt" => ("channelReadAt", false, &["channelId"]),
                "unseen" => ("channelHasUnseen", false, &["channel"]),
                "seed" => ("seedChannelRead", true, &["channels"]),
                "count" => ("countUnseenChannels", false, &["channels"]),
                "gap" => ("noteChannelGap", true, &["channelId", "hasGap"]),
                "hasGap" => ("channelHasGap", false, &["channelId"]),
                "forget" => ("forgetChannelRead", true, &["channelIds"]),
                "isReport" => ("isSpaceReportMessage", false, &["payload"]),
                "message" => ("spaceReportMessage", false, &["spaceId", "report"]),
                "apply" => ("applyIncomingSpaceReportRecord", true, &["message", "envelopeSpaceId", "senderId", "myDeviceId"]),
                other => panic!("house-chat-unread: no op {other}"),
            };
            let mut args = Map::new();
            for k in names {
                if let Some(t) = st[*k].as_str() {
                    args.insert((*k).into(), json!(t));
                }
            }
            let got = match thrown(call(&mut r.m, fun, &args, now, write)) {
                Ok(Value::String(t)) => serde_json::from_str(&t).unwrap(),
                Ok(Value::Null) => Value::Null,
                Ok(v) => panic!("{op}: {v}"),
                Err(t) => t,
            };
            assert_eq!(got, st["ret"], "house-chat-unread {name} step {i} ({op}): answer");
            r.check_after("house-chat-unread", &name, i, st);
        }
    }
    assert!(steps >= 100, "house-chat-unread: {steps} steps");
}
