//! Card 6's house sync line against the web app's vectors (house-line.json,
//! 4008a; writer `scripts/native-shared/vectors/house-line.ts`, written
//! before the web ran them on the core): every step replays through the JSON
//! face the way the adapters call it and gives the same answer, byte for
//! byte — the gated fields, the line's login, the wake preference, whom an
//! event wakes, the roaming pointer, the own preference in the roster, a
//! member's preference from the line, and what may come into a house (with
//! the signature checks' recorded answers).

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    now: Arc<AtomicI64>,
}

fn rig() -> Rig {
    let now = Arc::new(AtomicI64::new(0));
    let clock_now = now.clone();
    let store = Arc::new(MemoryStore::default());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || clock_now.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now }
}

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-line.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// `Date.parse` of a text beyond the ISO form: the step's `dates`, then the
/// ISO forms.
fn date_parse(st: &Value, s: &str) -> Value {
    if let Some(v) = st.get("dates").and_then(|d| d.get(s)) {
        return v.clone();
    }
    match parse_iso(s) {
        Some(ms) => json!(ms as f64),
        None => panic!("no V8 answer for Date.parse({s:?}) — add it to the step's `dates`"),
    }
}

/// The web's answer to one need of the core.
fn answer(st: &Value, need: &Value) -> Value {
    let key = need["key"].as_str().unwrap();
    let args: Vec<Option<Value>> = need["args"].as_array().unwrap().iter().map(|a| a.as_str().map(|t| serde_json::from_str(t).unwrap())).collect();
    match need["fn"].as_str().unwrap() {
        "dateParse" => date_parse(st, args[0].as_ref().unwrap().as_str().unwrap()),
        "may" => {
            let may: Value = serde_json::from_str(st["may"].as_str().unwrap()).unwrap();
            may.get(args[0].as_ref().unwrap().as_str().unwrap()).cloned().unwrap_or(Value::Null)
        }
        "myDeviceId" => st.get("myId").cloned().unwrap_or(Value::Null),
        _ => match st.get("asked").and_then(|a| a.get(key)) {
            Some(v) => v.clone(),
            None => panic!("no recorded answer for {key}"),
        },
    }
}

/// One question or action of the line, asked again until every answer is there.
fn call(r: &mut Rig, st: &Value, act: bool, op: &str, args: Map<String, Value>) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..16 {
        let mut q = args.clone();
        q.insert((if act { "op" } else { "q" }).into(), json!(op));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let done = if act { r.m.act(Card::House, json!({ "line": q }))? } else { r.m.query(Card::House, json!({ "line": q }))? };
        match done.get("need") {
            Some(need) if done.is_object() => {
                for n in need.as_array().unwrap() {
                    let k = n["key"].as_str().unwrap().to_string();
                    assert!(!answers.contains_key(&k), "asked twice: {k}");
                    answers.insert(k, answer(st, n));
                }
            }
            _ => return Ok(done),
        }
    }
    panic!("{op}: still asking after 16 rounds")
}

/// The adapter's error for a refusal: the TypeError JavaScript threw.
fn thrown(r: Result<Value, CoreError>) -> Value {
    match r {
        Ok(Value::Null) => Value::Null,
        Ok(Value::String(t)) => Value::String(t),
        Ok(v) => Value::String(v.to_string()),
        Err(CoreError::Refused("people-type-error")) => json!({ "throws": "TypeError" }),
        Err(CoreError::Format(_)) => json!({ "throws": "Error" }),
        Err(e) => panic!("{e}"),
    }
}

fn args_of(st: &Value, keep: &[&str]) -> Map<String, Value> {
    keep.iter().filter_map(|k| st.get(*k).map(|v| ((*k).to_string(), v.clone()))).collect()
}

fn text_of(store: &MemoryStore, key: &aregoland_core::doors::LocalKey) -> Value {
    match store.get_committed(key).unwrap() {
        Some(b) => Value::String(String::from_utf8(b).unwrap()),
        None => Value::Null,
    }
}

/// The login's effects over a step's frames, as the web's checker has them.
fn login(r: &mut Rig, st: &Value) -> Value {
    let frames: Vec<Value> = serde_json::from_str(st["frames"].as_str().unwrap()).unwrap();
    let (mut rets, mut closed, mut ready, mut warned, mut token) = (Vec::new(), 0, 0, 0, Value::Null);
    let mut is_ready = false;
    for f in frames {
        let reply = call(r, st, false, "spaceLineAuthReply", Map::from_iter([("data".to_string(), Value::String(f.to_string()))])).unwrap();
        let handled = match reply["kind"].as_str().unwrap() {
            "none" => false,
            "challenge" => true,
            "refused" => {
                warned += 1;
                closed += 1;
                true
            }
            "error" => {
                closed += 1;
                true
            }
            "ready" => {
                if let Some(t) = reply.get("token").and_then(Value::as_str) {
                    token = serde_json::from_str(t).unwrap();
                }
                if !is_ready {
                    is_ready = true;
                    ready += 1;
                }
                true
            }
            k => panic!("kind {k}"),
        };
        rets.push(Value::Bool(handled));
    }
    json!({ "ret": Value::Array(rets).to_string(), "closed": closed, "ready": ready, "warned": warned, "token": token })
}

#[test]
fn house_line_vectors() {
    let doc = vectors();
    let (mut n, mut bad) = (0, Vec::new());
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        for st in sc["steps"].as_array().unwrap() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            let op = st["op"].as_str().unwrap();
            let (got, want) = match op {
                "raw" => {
                    let key = match st["key"].as_str().unwrap() {
                        "aregoland_spaces" => &keys::AREGOLAND_SPACES,
                        "aregoland_space_wake_cursor" => &keys::AREGOLAND_SPACE_WAKE_CURSOR,
                        k => panic!("raw {k}"),
                    };
                    match st["value"].as_str() {
                        Some(v) => r.store.put(key, v.as_bytes()).unwrap(),
                        None => r.store.remove(key).unwrap(),
                    }
                    n += 1;
                    continue;
                }
                // The identity is the web's; the core hears it as `myId`.
                "identity" => {
                    n += 1;
                    continue;
                }
                "gated" => (thrown(call(&mut r, st, false, "syncLeavesGatedFieldsOpen", args_of(st, &["args"]))), st["ret"].clone()),
                "reply" => {
                    let got = login(&mut r, st);
                    let want = json!({ "ret": st["ret"], "closed": st["closed"], "ready": st["ready"], "warned": st["warned"], "token": st["token"] });
                    (got, want)
                }
                "normalize" => (thrown(call(&mut r, st, false, "normalizeSpaceWakePref", args_of(st, &["value"]))).as_str().map(|t| Value::String(json!(t).to_string())).unwrap_or(Value::Null), st["ret"].clone()),
                "mayWake" => (thrown(call(&mut r, st, false, "mayWake", args_of(st, &["pref", "cls"]))), st["ret"].clone()),
                "isMessage" => (thrown(call(&mut r, st, false, "isSpaceWakePrefMessage", args_of(st, &["payload"]))), st["ret"].clone()),
                "select" => (thrown(call(&mut r, st, false, "selectSpaceWakeTargets", args_of(st, &["space", "selfDeviceId", "targets", "cursor", "cap"]))), st["ret"].clone()),
                "wake" => {
                    let mut a = args_of(st, &["space", "targets"]);
                    a.insert("selfDeviceId".into(), json!(json!(st_me(&doc)).to_string()));
                    a.insert("cap".into(), json!(st["cap"].to_string()));
                    let got = thrown(call(&mut r, st, true, "wakeSpaceMembers", a));
                    // The web's `wakeSpaceMembers` answers nothing; the record is the pointer.
                    (if got.is_object() { got } else { Value::Null }, st["ret"].clone())
                }
                "publish" | "reassert" | "incoming" => {
                    let (name, keep): (&str, &[&str]) = match op {
                        "publish" => ("publishSpaceWakePref", &["spaceId", "wake"]),
                        "reassert" => ("reassertSpaceWakePref", &["spaceId", "localPref"]),
                        _ => ("applyIncomingWakePref", &["payload", "senderDeviceId"]),
                    };
                    let got = thrown(call(&mut r, st, true, name, args_of(st, keep)));
                    if got.is_object() || st["ret"].is_object() {
                        (got, st["ret"].clone())
                    } else {
                        // The screens hear of a write (`notifySpacesChanged`).
                        let wrote = !(got.is_null() || got == "false");
                        let heard = st["events"].as_array().unwrap().iter().any(|e| e == "aregoland:spaces-changed");
                        (json!(wrote), json!(heard))
                    }
                }
                "admit" => (thrown(call(&mut r, st, false, "admitSpaceSync", args_of(st, &["input"]))), st["ret"].clone()),
                other => panic!("no op {other}"),
            };
            if got != want {
                bad.push(format!("{} · step {n} {op}:\n  got  {got}\n  want {want}", sc["name"]));
            }
            let after = json!({ "aregoland_spaces": text_of(&r.store, &keys::AREGOLAND_SPACES), "aregoland_space_wake_cursor": text_of(&r.store, &keys::AREGOLAND_SPACE_WAKE_CURSOR) });
            if after != st["after"]["store"] {
                bad.push(format!("{} · step {n} {op} store:\n  got  {after}\n  want {}", sc["name"], st["after"]["store"]));
            }
            n += 1;
        }
    }
    assert!(bad.is_empty(), "{} differences in {n} steps:\n{}", bad.len(), bad.join("\n"));
    assert!(n > 250, "only {n} steps");
}

/// The device the writer wakes from (`ME` of the fixtures).
fn st_me(_doc: &Value) -> String {
    let p = format!("{}/../scripts/native-shared/vectors/house-line-fixtures.json", env!("CARGO_MANIFEST_DIR"));
    let fx: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    fx["me"]["id"].as_str().unwrap().to_string()
}
