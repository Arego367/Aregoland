//! Card 5's two answers the web kept until 4460j against the web app's vectors
//! (`day-answers.json`; writer `scripts/native-shared/vectors/day-answers.ts`,
//! written before the web ran them on the core): which way the conflict
//! dialog's decline goes and what a guardian's answer to a child's proposal
//! files. Every step replays through the JSON face as the adapters ask it —
//! the same answer text; a question writes nothing, so the stores stay as
//! seeded (what the web wrote after is the adapter's half).

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, s};
use serde_json::{json, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day-answers.json", env!("CARGO_MANIFEST_DIR"));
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
fn day_answers_replay() {
    let d = doc();
    let keys: Vec<String> = d["keys"].as_array().unwrap().iter().map(s).collect();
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
            let got = answered(r.m.query(Card::Day, json!({ "alt": { "q": st["q"], "args": st["a"] } })));
            assert_eq!(got, s(&st["r"]), "{name} step {i} ({}): answer to {}", st["q"], st["a"]);
            for k in &keys {
                let held = r.store.inner.get(&LocalKey::known(k).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap());
                assert_eq!(held.as_deref(), sc["seed"].get(k).and_then(Value::as_str), "{name} step {i}: a question wrote {k}");
            }
            n += 1;
        }
    }
    assert!(n >= 57, "{n} steps");
}
