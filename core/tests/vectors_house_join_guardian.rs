//! Card 6's house join gate against the web app's vectors
//! (house-join-guardian.json, 4012c; writer
//! `scripts/native-shared/vectors/house-join-guardian.ts`, written before the
//! web ran them on the core). The scenarios replay through the JSON face the
//! way the adapter (`space-join-guardian.ts`) calls it: the same answer, the
//! same change events and the same stored texts. A rule's facts are answered
//! from the step's `facts`, and the core must ask exactly the ones the web
//! read, in the same order (`asked`).

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::viewmodel::{AppModel, Card, CoreError};
use people_rig::*;
use serde_json::{json, Map, Value};

const WISH_EVENT: &str = "aregoland-space-join-wish-changed";

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-join-guardian.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// One op of the `roles` part; the facts asked come back in order.
fn call(m: &mut AppModel, st: &Value, op: &str, args: &Map<String, Value>, clock: i64, write: bool, asked: &mut Vec<String>) -> Result<Value, CoreError> {
    let facts: Value = st["facts"].as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null);
    let mut answers = Map::new();
    for _ in 0..20 {
        let mut q = args.clone();
        q.insert(if write { "op" } else { "q" }.into(), json!(op));
        q.insert("clock".into(), json!(clock.to_string()));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let v = if write { m.act(Card::House, json!({ "roles": q })) } else { m.query(Card::House, json!({ "roles": q })) }?;
        let Some(need) = v.get("need").filter(|_| v.is_object()).cloned() else { return Ok(v) };
        for n in need.as_array().unwrap() {
            let f = n["fn"].as_str().unwrap().to_string();
            assert!(facts.get(&f).is_some(), "{op}: asked {f} without facts");
            answers.insert(n["key"].as_str().unwrap().to_string(), facts[&f].clone());
            asked.push(f);
        }
    }
    panic!("{op}: still asking");
}

fn put(args: &mut Map<String, Value>, k: &str, v: &Value) {
    if let Some(t) = v.as_str() {
        args.insert(k.into(), json!(t));
    }
}

#[test]
fn house_join_guardian_vectors() {
    let doc = doc();
    let mut steps = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let now = st["now"].as_i64().unwrap();
            r.now.store(now, Ordering::SeqCst);
            if r.common(st) {
                r.check_after("house-join-guardian", &name, i, st);
                continue;
            }
            steps += 1;
            let op = st["op"].as_str().unwrap();
            let mut args = Map::new();
            for (to, from) in [("spaceId", "spaceId"), ("opts", "opts"), ("previous", "previous"), ("wishes", "wishes"), ("spaceSearchOff", "off")] {
                put(&mut args, to, &st[from]);
            }
            // (function, writes; the writer answers `{ret, fired}`)
            let (fun, write) = match op {
                "gate" => ("spaceJoinGate", false),
                "above" => ("spaceJoinGateAboveLevel", false),
                "walled" => ("houseJoinWalled", false),
                "blockedKey" => ("spaceJoinBlockedKey", false),
                "search" => ("isSpaceSearchHidden", false),
                "tile" => ("isSpacesTileHidden", false),
                "prune" => ("pruneSpaceJoinWishesIfSelfDetermined", true),
                "load" => ("loadSpaceJoinWishes", false),
                "add" => ("addSpaceJoinWish", true),
                "restore" => ("restoreSpaceJoinWish", true),
                "remove" => ("removeSpaceJoinWish", true),
                "withdraw" => ("withdrawSpaceJoinWish", true),
                "has" => ("hasSpaceJoinWish", false),
                "hasAbove" => ("hasAboveLevelSpaceJoinWish", false),
                "state" => ("spaceJoinWishState", false),
                other => panic!("house-join-guardian: no op {other}"),
            };
            let mut asked = Vec::new();
            let out = thrown(call(&mut r.m, st, fun, &args, now, write, &mut asked));
            let mut events: Vec<String> = Vec::new();
            let got = if write {
                let t: Value = match &out {
                    Ok(Value::String(t)) => serde_json::from_str(t).unwrap(),
                    other => panic!("{name} step {i} ({op}): writer answered {other:?}"),
                };
                if t["fired"] == json!(true) {
                    events.push(WISH_EVENT.into());
                }
                if t["ret"].is_null() { Value::Null } else { json!(t["ret"].to_string()) }
            } else {
                ret_text(out)
            };
            assert_eq!(got, st["ret"], "house-join-guardian {name} step {i} ({op}): answer");
            let want: Vec<String> = st["events"].as_array().unwrap().iter().map(s).collect();
            assert_eq!(events, want, "house-join-guardian {name} step {i} ({op}): events");
            if let Some(a) = st.get("asked").and_then(Value::as_array) {
                let want: Vec<String> = a.iter().map(s).collect();
                assert_eq!(asked, want, "house-join-guardian {name} step {i} ({op}): the facts read");
            }
            r.check_after("house-join-guardian", &name, i, st);
        }
    }
    assert!(steps >= 200, "house-join-guardian: {steps} steps");
}
