//! The move of card 5's old device-local calendar queue (4460ct) against the
//! web app's vectors (`day-invitation-queue.json`; writer
//! `scripts/native-shared/vectors/day-invitation-queue.ts`, written by the
//! web app's `migrateLegacyCalendarQueue` before it asked the core): every
//! step replays through the JSON face as the adapter asks it and gives the
//! same answer text.

mod people_rig;

use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, s};
use serde_json::{json, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day-invitation-queue.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

#[test]
fn day_invitation_queue_replay() {
    let d = doc();
    let mut r = rig();
    let mut n = 0;
    for sc in d["scenarios"].as_array().unwrap() {
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let c = json!({ "invitations": { "q": s(&st["q"]), "args": s(&st["a"]) } });
            let got = match r.m.query(Card::Day, c) {
                Ok(Value::String(t)) => t,
                Ok(other) => panic!("an answer that is no text: {other}"),
                Err(CoreError::Format(m)) if m.contains("TypeError: ") => json!({ "throws": "TypeError" }).to_string(),
                Err(e) => panic!("{e}"),
            };
            assert_eq!(got, s(&st["r"]), "{name} step {i}: answer to {}", st["a"]);
            n += 1;
        }
    }
    assert!(n >= 25, "{n} steps");
}
