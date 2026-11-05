//! House chat records, slice b, against the web app's vectors
//! (house-chat-records.json, 4014b; writer
//! `scripts/native-shared/vectors/house-chat-records.ts`, written before the
//! web ran them on the core). The cases are one function each, the web's
//! answers from `asked`; a refused payload is `{invalid}` here and the
//! adapter's `SpaceChatPayloadInvalidError` with that sentence on the web. The
//! scenarios replay through the JSON face the way `space-chats.ts` calls it —
//! the same answers and the same stored texts, in a store with a quota.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::jsv::jv::{lossy, Jv};
use aregoland_core::viewmodel::{AppModel, Card, CoreError};
use people_rig::*;
use serde_json::{json, Map, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-chat-records.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn call(m: &mut AppModel, op: &str, args: &Map<String, Value>, clock: i64, write: bool, asked: &[Value]) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..20 {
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
fn house_chat_records_cases() {
    let doc = doc();
    let mut r = rig();
    let cases = doc["cases"].as_array().unwrap();
    for (i, c) in cases.iter().enumerate() {
        let f = c["fn"].as_str().unwrap();
        let args = c["args"].as_object().unwrap();
        let asked = c["asked"].as_array().cloned().unwrap_or_default();
        let got = match call(&mut r.m, f, args, 0, false, &asked) {
            Ok(Value::String(t)) if f == "applyDecryptedContent" => {
                // The core's own JSON keeps the member order serde would sort.
                let v = Jv::parse(&t).unwrap();
                match v.get("invalid") {
                    Some(why) => json!(format!("throws SpaceChatPayloadInvalidError: invalid decrypted space-chat payload: {}", lossy(why.as_str().unwrap()))),
                    None => Value::String(v.get("msg").unwrap().text()),
                }
            }
            Ok(Value::String(t)) => Value::String(t),
            Ok(Value::Null) => Value::Null,
            Ok(other) => panic!("case {i} ({f}): {other}"),
            Err(CoreError::Refused("people-type-error")) => json!("throws TypeError"),
            Err(e) => panic!("case {i} ({f}): {e}"),
        };
        assert_eq!(got, c["ret"], "house-chat-records case {i} ({f} {})", Value::Object(args.clone()));
    }
    assert!(cases.len() >= 750, "{} cases", cases.len());
}

#[test]
fn house_chat_records_scenarios() {
    let doc = doc();
    let mut steps = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let now = st["now"].as_i64().unwrap();
            r.now.store(now, Ordering::SeqCst);
            if st["op"] == "quota" {
                *r.store.quota.lock().unwrap() = st["chars"].as_u64().map(|c| c as usize);
                if st["chars"].is_null() {
                    r.store.shelf.lock().unwrap().clear();
                }
                r.check_after("house-chat-records", &name, i, st);
                continue;
            }
            if r.common(st) {
                r.check_after("house-chat-records", &name, i, st);
                continue;
            }
            steps += 1;
            let op = st["op"].as_str().unwrap();
            let (fun, write, names): (&str, bool, &[&str]) = match op {
                "load" => ("loadSpaceChatMessages", false, &["channelId"]),
                "loadAll" => ("loadAllSpaceChatMessages", false, &[]),
                "isStored" => ("isSpaceChatMessageStored", false, &["channelId", "msg"]),
                "save" => ("saveSpaceChatRecord", true, &["channelId", "msg"]),
                "attach" => ("attachSpaceChatMediaRecord", true, &["channelId", "msgId", "mediaId"]),
                "find" => ("findSpaceChatMessage", false, &["channelId", "msgId"]),
                "pLoad" => ("loadPendingDecrypt", false, &["channelId"]),
                "pAdd" => ("addPendingDecryptRecord", true, &["channelId", "msg"]),
                "pPurge" => ("purgeExpiredPendingDecrypt", true, &[]),
                "pRemove" => ("removePendingDecrypt", true, &["channelId", "ids"]),
                other => panic!("house-chat-records: no op {other}"),
            };
            let mut args = Map::new();
            for k in names {
                if let Some(t) = st[*k].as_str() {
                    args.insert((*k).into(), json!(t));
                }
            }
            let got = match thrown(call(&mut r.m, fun, &args, now, write, &[])) {
                Ok(Value::String(t)) => serde_json::from_str(&t).unwrap(),
                Ok(Value::Null) => Value::Null,
                Ok(v) => panic!("{op}: {v}"),
                Err(t) => t,
            };
            assert_eq!(got, st["ret"], "house-chat-records {name} step {i} ({op}): answer");
            r.check_after("house-chat-records", &name, i, st);
        }
    }
    assert!(steps >= 60, "house-chat-records: {steps} steps");
}
