//! Card 5's event store and day frame against the web app's vectors
//! (`day-store.json`, 3897a; writer `scripts/native-shared/vectors/day-store.ts`,
//! written before the web ran them on the core): every step replays through
//! the JSON face as the adapters call it — the same answer text, the same
//! stored bytes, the same shelf. The rig is the browser's store with the
//! web's shelf (card 4's, `people_rig`); the clock stands where the writer's
//! stood.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, s};
use serde_json::{json, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day-store.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The answer text as the adapter reads it.
fn answered(r: Result<Value, CoreError>) -> String {
    match r {
        Ok(Value::String(t)) => t,
        Ok(other) => panic!("an answer that is no text: {other}"),
        Err(CoreError::Format(m)) if m.contains("TypeError: ") => json!({ "throws": "TypeError" }).to_string(),
        Err(e) => panic!("{e}"),
    }
}

/// Replays every scenario; `check` sees each step's answer and store.
pub fn replay(mut check: impl FnMut(&str, usize, &Value, &str, &people_rig::Rig)) -> usize {
    let d = doc();
    let keys: Vec<String> = d["keys"].as_array().unwrap().iter().map(s).collect();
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
            let full = st["full"] == json!(true);
            r.store.full.store(full, Ordering::SeqCst);
            let call = json!({ s(&st["p"]): { "q": st["q"], "args": st["a"] } });
            let got = if st["k"] == json!("q") { answered(r.m.query(Card::Day, call)) } else { answered(r.m.act(Card::Day, call)) };
            r.store.full.store(false, Ordering::SeqCst);
            check(&name, i, st, &got, &r);
            let _ = &keys;
            n += 1;
        }
    }
    n
}

#[test]
fn day_store_replay() {
    let keys: Vec<String> = doc()["keys"].as_array().unwrap().iter().map(s).collect();
    let n = replay(|name, i, st, got, r| {
        assert_eq!(got, s(&st["r"]), "{name} step {i} ({} {}): answer to {}", st["p"], st["q"], st["a"]);
        for k in &keys {
            let committed = r.store.inner.get(&LocalKey::known(k).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap());
            assert_eq!(committed.map(Value::String).unwrap_or(Value::Null), st["after"]["store"][k], "{name} step {i} ({}): stored {k}", st["q"]);
            let shelf = r.store.shelf.lock().unwrap().iter().find(|(x, _)| x == k).map(|(_, v)| Value::String(v.clone()));
            assert_eq!(shelf.unwrap_or(Value::Null), st["after"]["shelf"].get(k).cloned().unwrap_or(Value::Null), "{name} step {i} ({}): shelf {k}", st["q"]);
        }
    });
    assert!(n > 700, "{n} steps");
}
