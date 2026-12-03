//! Card 5's task messages the web kept until 4460au against the web app's
//! vectors (`day-task-messages.json`; writer
//! `scripts/native-shared/vectors/day-task-messages.ts`, written before the
//! web ran them on the core): a deleted task's and list's messages, an
//! invite's groups, a list's peer proofs, a leave's end state, a received
//! task's nudge. Every step replays through the JSON face as the adapters ask
//! it — the same answer text; a question writes nothing.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, s};
use serde_json::{json, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day-task-messages.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn answered(r: Result<Value, CoreError>) -> String {
    match r {
        Ok(Value::String(t)) => t,
        Ok(other) => panic!("an answer that is no text: {other}"),
        Err(CoreError::Format(m)) if m.contains("TypeError: ") => json!({ "throws": "TypeError" }).to_string(),
        Err(e) => panic!("{e}"),
    }
}

#[test]
fn day_task_messages_replay() {
    let d = doc();
    let now = parse_iso("2026-10-21T12:00:00.000Z").unwrap();
    let mut n = 0;
    for sc in d["scenarios"].as_array().unwrap() {
        let r = rig();
        r.now.store(now, Ordering::SeqCst);
        for (k, v) in sc["seed"].as_object().unwrap() {
            r.store.raw_put(&LocalKey::known(k).unwrap(), Some(v.as_str().unwrap()));
        }
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let got = answered(r.m.query(Card::Day, json!({ "taskinvites": { "q": st["q"], "args": st["a"] } })));
            assert_eq!(got, s(&st["r"]), "{name} step {i} ({}): answer to {}", st["q"], st["a"]);
            for k in sc["seed"].as_object().unwrap().keys() {
                let held = r.store.inner.get(&LocalKey::known(k).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap());
                assert_eq!(held.as_deref(), sc["seed"].get(k).and_then(Value::as_str), "{name} step {i}: a question wrote {k}");
            }
            n += 1;
        }
    }
    assert!(n >= 59, "{n} steps");
}
