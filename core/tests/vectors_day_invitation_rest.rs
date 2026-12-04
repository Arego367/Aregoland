//! What card 5's received invitations still decided on the web until 4460cj
//! — the own answer, a received cancellation, „Löschen" on many — against
//! the web app's vectors (`day-invitation-rest.json`; writer
//! `scripts/native-shared/vectors/day-invitation-rest.ts`, written by the web
//! app's `calendar-invitations.ts` before it asked the core). Every step
//! replays through the JSON face as the adapter calls it: the same answer
//! text and the same stored bytes; the clock stands where the writer's stood.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, s, Rig};
use serde_json::{json, Value};

const KEY: &str = "aregoland_calendar_invitations";

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day-invitation-rest.json", env!("CARGO_MANIFEST_DIR"));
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

fn rig_at(seed: Option<&str>, me: &str) -> Rig {
    let r = rig();
    r.now.store(parse_iso("2026-10-21T12:00:00.000Z").unwrap(), Ordering::SeqCst);
    r.store.raw_put(&LocalKey::known("aregoland_identity").unwrap(), Some(&json!({ "deviceId": me, "displayName": "Ich" }).to_string()));
    if let Some(t) = seed {
        r.store.raw_put(&LocalKey::known(KEY).unwrap(), Some(t));
    }
    r
}

fn call(r: &mut Rig, k: &str, q: &str, args: &str) -> String {
    let c = json!({ "invitations": { "q": q, "args": args } });
    if k == "q" { answered(r.m.query(Card::Day, c)) } else { answered(r.m.act(Card::Day, c)) }
}

fn stored(r: &Rig) -> Value {
    r.store.inner.get(&LocalKey::known(KEY).unwrap()).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
}

#[test]
fn day_invitation_rest_replay() {
    let d = doc();
    let me = s(&d["me"]);
    let mut n = 0;
    for sc in d["scenarios"].as_array().unwrap() {
        let mut r = rig_at(sc["seed"].as_str(), &me);
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let got = call(&mut r, &s(&st["k"]), &s(&st["q"]), &s(&st["a"]));
            assert_eq!(got, s(&st["r"]), "{name} step {i} ({}): answer to {}", st["q"], st["a"]);
            assert_eq!(stored(&r), st["after"], "{name} step {i} ({}): stored", st["q"]);
            n += 1;
        }
    }
    assert!(n >= 65, "{n} steps");
}
