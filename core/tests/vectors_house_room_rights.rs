//! Card 6's room rights against the web app's vectors (house-room-rights.json,
//! 4010d; writer `scripts/native-shared/vectors/house-room-rights.ts`, written
//! before the web ran them on the core). Every case replays through the JSON
//! face on the stores the web started from: the signature checks and the
//! deletion notes are asked of the core's own account card (card 2) on the
//! same store, the records this device signs are answered from what the web
//! read of the device and the strings it signed — and the answer and the
//! stores after are the web's, byte for byte.

use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const STORES: [(&str, &LocalKey); 4] = [
    ("aregoland_spaces", &keys::AREGOLAND_SPACES),
    ("aregoland_space_room_rights", &keys::AREGOLAND_SPACE_ROOM_RIGHTS),
    ("aregoland_space_room_rights_revoked", &keys::AREGOLAND_SPACE_ROOM_RIGHTS_REVOKED),
    ("aregoland_sync_tombstones", &keys::AREGOLAND_SYNC_TOMBSTONES),
];
const GATE: [&str; 5] = ["isSpaceMemberDevice", "isRemovedFromSpace", "spaceIdOfChannel", "judgeChannelSender", "channelSenderIsOutsider"];
const WRITERS: [&str; 4] = ["setMemberRoomRights", "removeMemberRoomRights", "backfillRoomRightsGrants", "applyIncomingRoomRights"];

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-room-rights.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn date_parse(s: &str) -> Value {
    match parse_iso(s) {
        Some(ms) => json!(ms as f64),
        None => Value::Null,
    }
}

/// The argument texts of a need, by name.
fn named(names: &[&str], args: &[Value]) -> Map<String, Value> {
    names.iter().zip(args).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

fn answer(m: &mut AppModel, account: &AppModel, c: &Value, need: &Value) -> Value {
    let a: Vec<Value> = need["args"].as_array().unwrap().clone();
    let name = c["name"].as_str().unwrap();
    match need["fn"].as_str().unwrap() {
        "chain" => {
            let mut q = named(&["sender", "identity", "account", "cert", "payload", "sig"], &a);
            q.insert("q".into(), json!("chain"));
            q.insert("stored".into(), json!(true));
            account.query(Card::Account, json!({ "cert": q })).unwrap()
        }
        "retired" => json!(false),
        "dateParse" => date_parse(parsed(&a[0]).as_str().unwrap()),
        "signer" => c["device"]["signer"].clone(),
        "sibling" => c["device"]["sibling"].clone(),
        "cert" => c["device"]["cert"].clone(),
        "sign" => {
            let canonical = parsed(&a[0]);
            c["signed"].as_array().unwrap().iter().find(|s| s[0] == canonical).unwrap_or_else(|| panic!("{name}: the web never signed {canonical}"))[1].clone()
        }
        // The deletion notes: card 2's sync part on this store, as the web adapter calls it.
        "resurrection" => m.query(Card::Account, json!({ "sync": { "q": "resurrection", "pot": parsed(&a[0]), "id": parsed(&a[1]), "ts": parsed(&a[2]) } })).unwrap(),
        "markTombstone" => {
            let at = parsed(&a[2]);
            if parsed(&a[1]).as_str().is_some_and(|s| !s.is_empty()) && at.as_f64().is_some_and(f64::is_finite) {
                m.act(Card::Account, json!({ "sync": { "op": "mark", "pot": parsed(&a[0]), "id": parsed(&a[1]), "at": at } })).unwrap();
            }
            Value::Null
        }
        "clearTombstone" => {
            m.act(Card::Account, json!({ "sync": { "op": "clear", "pot": parsed(&a[0]), "id": parsed(&a[1]) } })).unwrap();
            Value::Null
        }
        "exportTombstones" => {
            let t = m.query(Card::Account, json!({ "sync": { "q": "export", "pots": parsed(&a[0]) } })).unwrap();
            serde_json::from_str(t.as_str().unwrap()).unwrap()
        }
        f => panic!("{name}: unknown need {f}"),
    }
}

#[test]
fn house_room_rights_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 250, "house-room-rights.json: {} cases", cases.len());
    let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let fun = c["fn"].as_str().unwrap();
        let now = c["now"].as_f64().unwrap();
        let store = Arc::new(MemoryStore::default());
        for (k, key) in STORES {
            if let Some(v) = c["seed"].get(k).and_then(Value::as_str) {
                store.put(key, v.as_bytes()).unwrap();
            }
        }
        let mut m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now as i64) });
        let mut args: Map<String, Value> = c["args"].as_object().unwrap().clone();
        let part = if GATE.contains(&fun) { "gate" } else { "roles" };
        if part == "roles" {
            args.insert("clock".into(), json!(now.to_string()));
        }
        let mut answers = Map::new();
        let mut rounds = 0;
        let out = loop {
            rounds += 1;
            assert!(rounds < 600, "{name}: still asking");
            let mut q = args.clone();
            q.insert("q".into(), json!(fun));
            if part == "roles" {
                q.insert("answers".into(), Value::Object(answers.clone()));
            }
            match m.query(Card::House, json!({ part: q })) {
                Ok(v) if v.get("need").is_some() => {
                    for n in v["need"].as_array().unwrap() {
                        let k = n["key"].as_str().unwrap().to_string();
                        assert!(!answers.contains_key(&k), "{name}: asked twice: {k}");
                        let a = answer(&mut m, &account, c, n);
                        answers.insert(k, a);
                    }
                }
                Ok(v) if WRITERS.contains(&fun) => {
                    let _ = v;
                    let mut q = args.clone();
                    q.insert("op".into(), json!(fun));
                    q.insert("answers".into(), Value::Object(answers));
                    break m.act(Card::House, json!({ part: q }));
                }
                other => break other,
            }
        };
        let got = match out {
            Ok(Value::String(t)) if WRITERS.contains(&fun) => {
                // `{ret, changed, send}`: the adapter answers `ret`.
                let w: Value = serde_json::from_str(&t).unwrap();
                match t.find("\"ret\":") {
                    Some(_) if w.get("ret").is_some() => {
                        // The ret's own JSON text, member order kept.
                        let start = t.find("\"ret\":").unwrap() + 6;
                        let end = t.rfind(",\"changed\":").unwrap();
                        Value::String(t[start..end].to_string())
                    }
                    _ => Value::Null,
                }
            }
            Ok(Value::String(t)) => Value::String(t),
            Ok(Value::Null) => Value::Null,
            Ok(other) => panic!("{name}: answer {other}"),
            Err(CoreError::Refused("people-type-error")) => json!("throws TypeError"),
            Err(e) => panic!("{name}: {e:?}"),
        };
        // The writer keeps only the shape of the big snapshot: messages, records, withdrawals, the first id.
        let got = if name == "snapshot: cut by size" {
            let msgs: Value = serde_json::from_str(got.as_str().unwrap()).unwrap();
            let shape: Vec<Value> = msgs.as_array().unwrap().iter().map(|m| json!({ "n": m["records"].as_array().unwrap().len(), "r": m["revocations"].as_array().map_or(0, Vec::len), "first": m["records"][0]["id"] })).collect();
            let text: Vec<String> = shape.iter().map(|x| format!("{{\"n\":{},\"r\":{},\"first\":{}}}", x["n"], x["r"], x["first"])).collect();
            Value::String(format!("[{}]", text.join(",")))
        } else {
            got
        };
        assert_eq!(got, c["ret"], "{name}: answer");
        let _ = &mut m;
        for (k, key) in STORES {
            let held = store.get(key).unwrap().map(|b| String::from_utf8(b).unwrap());
            assert_eq!(held.as_deref(), c["stores"][k].as_str(), "{name}: {k}");
        }
    }
}
