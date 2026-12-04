//! The waiting line of a Haus's booking and absence messages (4460cu) against
//! the web app's vectors (`house-relay-queue.json`; writer
//! `scripts/native-shared/vectors/house-relay-queue.ts`, written by the web
//! app's `house-relay-pending.ts` before it asked the core): every step
//! replays through the JSON face of its part as the adapter asks it and gives
//! the same answer text.

mod people_rig;

use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, s};
use serde_json::{json, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-relay-queue.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

#[test]
fn house_relay_queue_replay() {
    let d = doc();
    let mut r = rig();
    let mut n = 0;
    for sc in d["scenarios"].as_array().unwrap() {
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let mut c = serde_json::Map::new();
            c.insert(s(&st["part"]), json!({ "q": s(&st["q"]), "args": s(&st["a"]) }));
            let got = match r.m.query(Card::Day, Value::Object(c)) {
                Ok(Value::String(t)) => t,
                Ok(other) => panic!("an answer that is no text: {other}"),
                Err(CoreError::Format(m)) if m.contains("TypeError: ") => json!({ "throws": "TypeError" }).to_string(),
                Err(e) => panic!("{e}"),
            };
            assert_eq!(got, s(&st["r"]), "{name} step {i} ({}): answer to {}", st["q"], st["a"]);
            n += 1;
        }
    }
    assert!(n >= 25, "{n} steps");
}
