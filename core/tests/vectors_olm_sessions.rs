//! The rules around the 1:1 Olm sessions against the web app's vectors
//! (olm-sessions.json, 4930c; writer
//! `scripts/native-shared/vectors/olm-sessions.ts`, written from
//! `olm/sessions.ts` before it ran on the core). Every case of `cases`
//! replays through the JSON face of card App's part `olm`, in order (the
//! repair gate carries its state from case to case), and the answer is the
//! web's. The `line` part is an end-to-end run on real Olm — the crypto stays
//! on the web, so it is the web's own byte-identity proof, not replayed here.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/olm-sessions.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The case's arguments as one JSON text, each member's own text kept as it is.
fn arg_text(args: &Value) -> String {
    let parts: Vec<String> = args.as_object().unwrap().iter().map(|(k, v)| format!("{}:{}", json!(k), v.as_str().unwrap())).collect();
    format!("{{{}}}", parts.join(","))
}

#[test]
fn every_rule_as_the_web_answered_it() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 200, "olm-sessions.json: {} cases", cases.len());
    assert!(doc["line"].as_array().unwrap().len() >= 60, "the line is there");
    let mut m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let mut wrong = Vec::new();
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let f = c["fn"].as_str().unwrap();
        let a = arg_text(&c["args"]);
        let got = if f == "peerOpened" {
            m.act(Card::App, json!({ "olm": { "op": f, "a": a } })).unwrap();
            Value::Null
        } else {
            let v = m.query(Card::App, json!({ "olm": { "q": f, "a": a } })).unwrap();
            Value::String(v.to_string())
        };
        if got != c["ret"] {
            wrong.push(format!("{name}: got {got} want {}", c["ret"]));
        }
    }
    assert!(wrong.is_empty(), "{} of {} cases differ:\n{}", wrong.len(), cases.len(), wrong.join("\n"));
}
