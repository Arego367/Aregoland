//! Card 6's house sync payload against the web app's vectors
//! (house-sync-payload.json, 4007a; writer
//! `scripts/native-shared/vectors/house-sync-payload.ts`, written before the
//! web ran them on the core): every step replays through the JSON face the
//! way the adapters in `spaces-domain.ts` call it and gives the same answer,
//! byte for byte — the full state per recipient, the guest cut, the
//! listing, the bundles per roster row, the attachment pointer.

mod house_sync_rig;

use std::sync::atomic::Ordering;

use aregoland_core::viewmodel::{Card, CoreError};
use house_sync_rig::*;
use serde_json::{json, Map, Value};

/// The step's own answers: `own`/`roster` (id → answer, missing = `null`),
/// the rest from the rig.
fn answer_of(st: &Value, need: &Value) -> Value {
    let table = |k: &str| -> Value { st.get(k).and_then(Value::as_str).map(|t| serde_json::from_str(t).unwrap()).unwrap_or(json!({})) };
    let id = || -> String { serde_json::from_str::<String>(need["args"][0].as_str().unwrap()).unwrap() };
    match need["fn"].as_str().unwrap() {
        "ownOffer" => table("own").get(id()).cloned().unwrap_or(Value::Null),
        "rosterOffer" => table("roster").get(id()).cloned().unwrap_or(Value::Null),
        _ => answer(st, need),
    }
}

/// One payload question, asked again until every answer is there.
pub fn ask_payload(r: &Rig, st: &Value, op: &str, args: Map<String, Value>) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..16 {
        let mut q = args.clone();
        q.insert("q".into(), json!(op));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let done = r.m.query(Card::House, json!({ "sync": q }))?;
        match done.get("need") {
            Some(need) if done.is_object() => {
                for n in need.as_array().unwrap() {
                    let k = n["key"].as_str().unwrap().to_string();
                    assert!(!answers.contains_key(&k), "asked twice: {k}");
                    answers.insert(k, answer_of(st, n));
                }
            }
            _ => return Ok(done),
        }
    }
    panic!("{op}: still asking after 16 rounds")
}

/// A JSON-text member of the step, parsed (`None` = absent).
fn member(st: &Value, k: &str) -> Option<Value> {
    st.get(k).and_then(Value::as_str).map(|t| serde_json::from_str(t).unwrap())
}

/// `x.k` as JSON text for the adapter (absent when `x` has no such member).
fn sub(x: &Option<Value>, k: &str) -> Option<Value> {
    x.as_ref().and_then(|v| v.get(k)).map(|v| Value::String(v.to_string()))
}

const STORES: [&str; 8] = ["appearance", "imageRefs", "me", "templates", "timetable", "holidays", "configs", "version"];

#[test]
fn house_sync_payload_vectors() {
    let doc = vectors("house-sync-payload.json");
    let mut n = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let r = rig();
        for st in sc["steps"].as_array().unwrap() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            let ask = |op: &str, args: Map<String, Value>| thrown(ask_payload(&r, st, op, args));
            let got = match st["op"].as_str().unwrap() {
                "seed" => Value::Null,
                "build" => {
                    let mut keep = vec![("space", "space"), ("recipientId", "recipientId")];
                    keep.extend(STORES.iter().map(|k| (*k, *k)));
                    // The adapter reads the stores under `space.id` first: when
                    // that read throws (a `null` house, an id that is no
                    // text), the core is never asked.
                    if st.get("appearance").is_none() {
                        assert!(st["ret"].get("throws").is_some(), "{st}");
                        st["ret"].clone()
                    } else {
                        ask("buildSyncPayload", args_of(st, &keep))
                    }
                }
                "bundle" => ask("memberBundleField", args_of(st, &[("m", "m"), ("me", "me")])),
                "forRecipient" => {
                    // The adapter reads `space.members`/`space.visibility`
                    // (a `null` house throws there) and keeps the caller's
                    // own payload for a member.
                    let space = member(st, "space");
                    if matches!(space, None | Some(Value::Null)) {
                        json!({ "throws": "TypeError" })
                    } else {
                        let mut args = args_of(st, &[("recipientId", "recipientId")]);
                        for k in ["members", "visibility"] {
                            if let Some(v) = sub(&space, k) {
                                args.insert(k.into(), v);
                            }
                        }
                        match ask("syncPayloadForRecipient", args) {
                            Value::String(v) if v == "\"member\"" => {
                                assert_eq!(st["same"], json!(st["full"] != json!("null")), "{st}");
                                st["full"].clone()
                            }
                            Value::String(v) if v == "\"guest\"" => ask("guestSyncPayload", args_of(st, &[("full", "full")])),
                            // Nothing: the adapter answers `null`.
                            Value::Null => json!("null"),
                            other => other,
                        }
                    }
                }
                "listed" => {
                    let space = member(st, "space");
                    if matches!(space, None | Some(Value::Null)) {
                        json!({ "throws": "TypeError" })
                    } else {
                        let mut args = Map::new();
                        if let Some(v) = sub(&space, "visibility") {
                            args.insert("visibility".into(), v);
                        }
                        match ask("spaceIsListed", args) {
                            Value::Bool(b) => Value::String(b.to_string()),
                            other => other,
                        }
                    }
                }
                "guest" => ask("guestSyncPayload", args_of(st, &[("full", "full")])),
                "sanitize" => ask("sanitizeAttachmentCloudFolder", args_of(st, &[("raw", "raw")])),
                other => panic!("no op {other}"),
            };
            assert_eq!(got, st["ret"], "{} · step {}: {}", sc["name"], st["op"], st);
            n += 1;
        }
    }
    assert!(n > 200, "only {n} steps");
}

/// The bundles ask the web — per id, and only for a text id.
#[test]
fn bundles_are_asked_per_id() {
    let r = rig();
    let q = json!({ "sync": { "q": "memberBundleField", "m": json!({ "deviceId": "a", "memberDevices": { "devices": [{ "deviceId": "a" }, { "deviceId": "b" }] } }).to_string(), "me": "\"a\"" } });
    let need = r.m.query(Card::House, q).unwrap();
    let fns: Vec<(String, String)> = need["need"].as_array().unwrap().iter().map(|n| (n["fn"].as_str().unwrap().to_string(), n["args"][0].as_str().unwrap().to_string())).collect();
    assert_eq!(fns, vec![("rosterOffer".to_string(), "\"b\"".to_string()), ("ownOffer".to_string(), "\"a\"".to_string())]);
    let q = json!({ "sync": { "q": "memberBundleField", "m": json!({ "deviceId": 5 }).to_string() } });
    assert_eq!(r.m.query(Card::House, q).unwrap(), json!("{}"));
}
