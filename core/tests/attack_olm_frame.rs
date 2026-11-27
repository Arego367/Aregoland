//! Attacks on the live line's Olm frame type (4931aj,
//! `core/src/cards/app/id_frame.rs`). Only a pre-key message (type 0, a
//! number) grants first use — no other type, no text "0"; only a normal
//! message without a session asks the repair; an untrusted sender is logged
//! but never repairs nor reintroduces; a stale key reintroduces; a bundle
//! moves only a line that is not on Olm yet and only when verified with Olm
//! keys.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "idframe": { "q": q, "a": a.to_string() } })).unwrap()
}

#[test]
fn only_a_pre_key_message_grants_and_only_a_lost_session_repairs() {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    for t in [json!(1), json!(2), json!("0"), json!(-0.5), Value::Null] {
        assert_eq!(ask(&m, "olmType", json!({ "type": t }))["preKey"], json!(false), "{t}");
    }
    assert_eq!(ask(&m, "olmType", json!({ "type": 0 }))["preKey"], json!(true));
    let f = |t: Value, e: &str| ask(&m, "olmFailed", json!({ "type": t, "error": e }));
    assert_eq!(f(json!(0), "noSession")["repair"], json!(false));
    assert_eq!(f(json!(1), "noSession")["repair"], json!(true));
    let u = f(json!(1), "untrusted");
    assert_eq!((u["repair"].clone(), u["reintroduce"].clone(), u["log"].clone()), (json!(false), json!(false), json!(true)));
    assert_eq!(f(json!(0), "stale")["reintroduce"], json!(true));
    assert_eq!(f(json!(1), "other")["log"], json!(false));
    let b = |v: bool, o: bool| ask(&m, "bundleOlm", json!({ "verifiedOlm": v, "onOlm": o }))["choose"].clone();
    assert_eq!((b(true, false), b(true, true), b(false, false)), (json!(true), json!(false), json!(false)));
}
