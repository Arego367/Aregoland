//! Card 5's booking flow the web kept until 4460av against the web app's
//! vectors (`day-booking-flow.json`; writer
//! `scripts/native-shared/vectors/day-booking-flow.ts`, written before the
//! web ran it on the core). Every step replays through the JSON face as the
//! adapter calls it — the same answer text; a question writes nothing, an
//! act leaves the store as the web left it.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, s};
use serde_json::{json, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day-booking-flow.json", env!("CARGO_MANIFEST_DIR"));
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
fn day_booking_flow_replay() {
    let d = doc();
    let now = parse_iso("2026-10-21T12:00:00.000Z").unwrap();
    let mut n = 0;
    for sc in d["scenarios"].as_array().unwrap() {
        let mut r = rig();
        r.now.store(now, Ordering::SeqCst);
        for (k, v) in sc["seed"].as_object().unwrap() {
            r.store.raw_put(&LocalKey::known(k).unwrap(), Some(v.as_str().unwrap()));
        }
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let call = json!({ "bookings": { "q": st["q"], "args": st["a"] } });
            let got = if st["k"] == json!("a") { answered(r.m.act(Card::Day, call)) } else { answered(r.m.query(Card::Day, call)) };
            assert_eq!(got, s(&st["r"]), "{name} step {i} ({}): answer to {}", st["q"], st["a"]);
            for k in ["aregoland_booking_templates", "aregoland_booking_requests"] {
                let held = r.store.inner.get(&LocalKey::known(k).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap());
                if st["k"] == json!("a") {
                    assert_eq!(held.as_deref(), st["after"][k].as_str(), "{name} step {i}: {k} after the act");
                } else {
                    assert_eq!(held.as_deref(), sc["seed"].get(k).and_then(Value::as_str), "{name} step {i}: a question wrote {k}");
                }
            }
            n += 1;
        }
    }
    assert!(n >= 70, "{n} steps");
}
