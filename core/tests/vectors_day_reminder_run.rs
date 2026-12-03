//! Card 5's local reminder runner round the web kept until 4460bq against
//! the web app's vectors (`day-reminder-run.json`; writer
//! `scripts/native-shared/vectors/day-reminder-run.ts`, written by driving
//! the runner before it asked the core). Every step replays through the JSON
//! face as the adapter asks it — the same answer text; a question writes
//! nothing (the plan itself is the web's IndexedDB).

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::js::parse_iso;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, s};
use serde_json::{json, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day-reminder-run.json", env!("CARGO_MANIFEST_DIR"));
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
fn day_reminder_run_replay() {
    let d = doc();
    let now = parse_iso("2026-10-21T12:00:00.000Z").unwrap();
    let mut n = 0;
    for sc in d["scenarios"].as_array().unwrap() {
        let r = rig();
        r.now.store(now, Ordering::SeqCst);
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let call = json!({ "reminders": { "q": st["q"], "args": st["a"] } });
            assert_eq!(answered(r.m.query(Card::Day, call)), s(&st["r"]), "{name} step {i} ({}): answer to {}", st["q"], st["a"]);
            n += 1;
        }
    }
    assert!(n >= 20, "{n} steps");
}
