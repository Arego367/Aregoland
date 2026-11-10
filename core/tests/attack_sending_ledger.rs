//! Attacks on the sending ledger through card 0's part `delivery` (4454p):
//! a further identity's sending leaking onto the other own devices, the
//! write-behind overwriting a ledger that changed meanwhile, a done sending
//! reopened, a forged arrival marking „reached" what was never parked there,
//! a shape the face does not know.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn setup() -> (Arc<MemoryStore>, AppModel) {
    let store = Arc::new(MemoryStore::default());
    let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    (store, m)
}

fn act(m: &mut AppModel, a: Value) -> Value {
    match m.act(Card::App, json!({ "delivery": a })).unwrap() {
        Value::String(s) => serde_json::from_str(&s).unwrap(),
        other => panic!("{other}"),
    }
}

/// A sending of a further own identity never travels — not when it is
/// noted, not when it is dropped, not when it arrives, not when adopted.
#[test]
fn another_identitys_sending_stays_on_this_device() {
    let (_s, mut m) = setup();
    let d = act(&mut m, json!({ "op": "parked", "id": "chat:x", "target": "P@AL-ID", "receipt": "x", "now": 1 }));
    assert_eq!(d["sync"], json!([]));
    let d = act(&mut m, json!({ "op": "drop", "ids": ["chat:x"] }));
    assert_eq!((d["ret"].clone(), d["sync"].clone()), (json!(1), json!([])));
    let d = act(&mut m, json!({ "op": "upsert", "item": r#"{"id":"chat:y","parked":{"P@AL-ID":"y"},"reached":{}}"# }));
    assert_eq!(d["ret"], json!(false));
    let d = act(&mut m, json!({ "op": "adopt", "identity": "AL-ID", "raw": r#"[{"id":"chat:z","parked":{"P":"z"},"reached":{"P":"z"}}]"# }));
    assert_eq!(d["sync"], json!([]));
    assert_eq!(act(&mut m, json!({ "op": "ledgerPot" }))["ret"], json!([]), "nothing of the identity in the pot");
}

/// A burst written behind never overwrites a ledger another tab stored meanwhile.
#[test]
fn the_write_behind_never_overwrites_a_newer_ledger() {
    let (store, mut m) = setup();
    act(&mut m, json!({ "op": "parked", "id": "chat:a", "target": "P", "receipt": "a", "now": 1 }));
    let d = act(&mut m, json!({ "op": "parked", "id": "chat:b", "target": "P", "receipt": "b", "now": 2 }));
    assert_eq!(d["schedule"], json!(true));
    store.put(&keys::AREGOLAND_SENDING_LEDGER, br#"[{"id":"other","parked":{},"reached":{}}]"#).unwrap();
    act(&mut m, json!({ "op": "flush" }));
    let raw = String::from_utf8(store.get(&keys::AREGOLAND_SENDING_LEDGER).unwrap().unwrap()).unwrap();
    assert_eq!(raw, r#"[{"id":"other","parked":{},"reached":{}}]"#);
    let d = act(&mut m, json!({ "op": "parked", "id": "chat:c", "target": "P", "receipt": "c", "now": 3 }));
    assert_eq!(d["dropped"], json!(false), "the stale list was already gone at the flush");
}

/// A sending that reached everyone stays reached; a forged arrival cannot
/// mark a receipt reached that was never parked for that target.
#[test]
fn reached_is_never_reopened_or_forged() {
    let (_s, mut m) = setup();
    act(&mut m, json!({ "op": "upsert", "item": r#"{"id":"chat:d","parked":{},"reached":{},"done":true,"updatedAt":"2026-10-21T12:00:00.000Z"}"# }));
    for op in ["parked", "reached"] {
        act(&mut m, json!({ "op": op, "id": "chat:d", "target": "P", "receipt": "new", "now": 9_999_999_999_999u64 }));
    }
    assert_eq!(act(&mut m, json!({ "op": "ledgerGet", "id": "chat:d" }))["ret"]["done"], json!(true));
    act(&mut m, json!({ "op": "parked", "id": "chat:e", "target": "P", "receipt": "real", "now": 1 }));
    act(&mut m, json!({ "op": "upsert", "item": r#"{"id":"chat:e","parked":{"P":"real"},"reached":{"P":"forged"},"updatedAt":"2099-01-01T00:00:00.000Z"}"# }));
    let e = act(&mut m, json!({ "op": "ledgerGet", "id": "chat:e" }))["ret"].clone();
    assert_eq!(e["reached"], json!({}), "{e}");
}

/// A member the shape does not know, or a record that is no JSON, is refused.
#[test]
fn an_unknown_shape_is_refused() {
    let (_s, mut m) = setup();
    for a in [
        json!({ "op": "parked", "id": "x", "target": "P", "receipt": "r", "now": 1, "evil": 1 }),
        json!({ "op": "upsert", "item": "{not json" }),
        json!({ "op": "adopt", "raw": "[", "identity": "AL" }),
        json!({ "op": "drop", "ids": [1] }),
    ] {
        let got = m.act(Card::App, json!({ "delivery": a.clone() }));
        assert!(matches!(got, Err(CoreError::Format(_))), "{a}: {got:?}");
    }
    let got = m.query(Card::App, json!({ "delivery": { "q": "merge", "mine": "{}", "theirs": "nope" } }));
    assert!(matches!(got, Err(CoreError::Format(_))), "{got:?}");
}
