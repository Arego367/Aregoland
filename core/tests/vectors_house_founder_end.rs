//! Card 6's founder and anchor against the web app's vectors
//! (house-founder-end.json, 4011a; writer
//! `scripts/native-shared/vectors/house-founder-end.ts`, written before the
//! web ran them on the core). The store scenarios replay through the JSON
//! face the way the adapters (`space-founder-gone.ts`,
//! `space-founder-gone-status.ts`, `space-anchor-failure.ts`) call it: the
//! same answer, the same change events, the same stored texts. The sibling
//! cases (`space-founder-sibling.ts`) ask card 2's chain and certificate
//! checks of the core's own account card — and the answer is the web's, byte
//! for byte.

mod people_rig;

use std::sync::atomic::Ordering;
use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use people_rig::*;
use serde_json::{json, Map, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-founder-end.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

const GONE_EVENT: &str = "aregoland-space-founder-gone";
const ANCHOR_EVENT: &str = "aregoland-space-anchor-failed";

/// One op of the `roles` part, its rounds answered until nothing is missing
/// (`houseRoles` / `houseRolesAct` / `houseRolesAsync`).
fn call(m: &mut AppModel, account: Option<&AppModel>, op: &str, args: &Map<String, Value>, clock: i64, write: bool) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..50 {
        let mut q = args.clone();
        q.insert(if write { "op" } else { "q" }.into(), json!(op));
        q.insert("clock".into(), json!(clock.to_string()));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let v = if write { m.act(Card::House, json!({ "roles": q })) } else { m.query(Card::House, json!({ "roles": q })) }?;
        let Some(need) = v.get("need").filter(|_| v.is_object()).cloned() else { return Ok(v) };
        for n in need.as_array().unwrap() {
            let k = n["key"].as_str().unwrap().to_string();
            answers.insert(k, answer(account.expect("a store op asked"), n));
        }
    }
    panic!("{op}: still asking");
}

fn named(names: &[&str], args: &[Value]) -> Map<String, Value> {
    names.iter().zip(args).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect()
}

/// Card 2's checks, asked of the core's own account card.
fn answer(account: &AppModel, need: &Value) -> Value {
    let a: Vec<Value> = need["args"].as_array().unwrap().clone();
    match need["fn"].as_str().unwrap() {
        "fullChain" => {
            let mut q = named(&["sender", "identity", "account", "cert", "payload", "sig"], &a);
            q.insert("q".into(), json!("chain"));
            q.insert("stored".into(), json!(false));
            account.query(Card::Account, json!({ "cert": q })).unwrap()
        }
        "deviceCert" => {
            let mut q = named(&["deviceId", "identity", "account", "cert"], &a);
            q.insert("q".into(), json!("certificate"));
            q.insert("actor".into(), json!(false));
            account.query(Card::Account, json!({ "cert": q })).unwrap()
        }
        "retiredKey" => json!(false),
        f => panic!("unknown need {f}"),
    }
}

/// A step's member as the adapter hands it: JSON text (absent = `undefined`).
fn put(args: &mut Map<String, Value>, k: &str, v: &Value) {
    if let Some(t) = v.as_str() {
        args.insert(k.into(), json!(t));
    }
}

/// A raw id of the step as the JSON text of a string.
fn id_text(st: &Value) -> Value {
    json!(Value::String(s(&st["id"])).to_string())
}

#[test]
fn house_founder_end_store_vectors() {
    let doc = doc();
    let mut steps = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let now = st["now"].as_i64().unwrap();
            r.now.store(now, Ordering::SeqCst);
            if r.common(st) {
                r.check_after("house-founder-end", &name, i, st);
                continue;
            }
            steps += 1;
            let op = st["op"].as_str().unwrap();
            let mut args = Map::new();
            let (fun, write, event) = match op {
                "goneAction" => {
                    put(&mut args, "value", &st["value"]);
                    ("normalizeFounderGoneAction", false, None)
                }
                "gone" => {
                    args.insert("spaceId".into(), id_text(st));
                    ("founderGoneFor", false, None)
                }
                "allGone" => ("allFounderGone", false, None),
                "markGone" => {
                    args.insert("spaceId".into(), id_text(st));
                    put(&mut args, "founderGoneAt", &st["at"]);
                    put(&mut args, "graceEndsAt", &st["ends"]);
                    ("markFounderGone", true, Some(GONE_EVENT))
                }
                "clearGone" => {
                    args.insert("spaceId".into(), id_text(st));
                    ("clearFounderGone", true, Some(GONE_EVENT))
                }
                "failure" => {
                    args.insert("spaceId".into(), id_text(st));
                    ("loadSpaceAnchorFailure", false, None)
                }
                "failures" => ("loadSpaceAnchorFailures", false, None),
                "noteFailure" => {
                    args.insert("spaceId".into(), id_text(st));
                    for (k, from) in [("spaceName", "name"), ("reason", "reason"), ("status", "status"), ("code", "code")] {
                        put(&mut args, k, &st[from]);
                    }
                    ("noteSpaceAnchorFailure", true, Some(ANCHOR_EVENT))
                }
                "clearFailure" => {
                    args.insert("spaceId".into(), id_text(st));
                    ("clearSpaceAnchorFailure", true, Some(ANCHOR_EVENT))
                }
                other => panic!("house-founder-end: no op {other}"),
            };
            let out = thrown(call(&mut r.m, None, fun, &args, now, write));
            let mut events: Vec<String> = Vec::new();
            let got = if write {
                match out {
                    Ok(Value::String(t)) => {
                        if t == "true" {
                            events.push(event.unwrap().into());
                        }
                        Value::Null
                    }
                    other => panic!("{name} step {i} ({op}): writer answered {other:?}"),
                }
            } else {
                ret_text(out)
            };
            assert_eq!(got, st["ret"], "house-founder-end {name} step {i} ({op}): answer");
            let want: Vec<String> = st["events"].as_array().unwrap().iter().map(s).collect();
            assert_eq!(events, want, "house-founder-end {name} step {i} ({op}): events");
            r.check_after("house-founder-end", &name, i, st);
        }
    }
    assert!(steps >= 250, "house-founder-end: {steps} steps");
}

#[test]
fn house_founder_end_sibling_vectors() {
    let doc = doc();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 40, "house-founder-end: {} cases", cases.len());
    let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let now = c["now"].as_f64().unwrap() as i64;
        let mut m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now) });
        let args = c["args"].as_object().unwrap().clone();
        let got = match call(&mut m, Some(&account), c["fn"].as_str().unwrap(), &args, now, false) {
            Ok(Value::String(t)) => Value::String(t),
            Ok(Value::Null) => Value::Null,
            Ok(other) => panic!("{name}: answer {other}"),
            Err(CoreError::Refused("people-type-error")) => json!("throws TypeError"),
            Err(e) => panic!("{name}: {e:?}"),
        };
        assert_eq!(got, c["ret"], "{name}");
    }
}
