//! Attacks on card 11's pocket money configs (cover 4456, piece 4456r): a
//! received config decides how much a child is credited, so a bent one must
//! never be taken, a stamp from the future must not win, an older one must
//! never replace a newer one, lifting must write each `carried` record once,
//! and the JSON face refuses bent questions.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_794_301_200_000; // 2026-11-10T09:00:00Z

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) };
    (AppModel::new(cx), store)
}

fn cfg(at: &str, extra: Value) -> Value {
    let mut c = json!({ "childId": "K", "amountCents": 500, "rhythm": "weekly", "weekday": 1, "startDate": "2026-03-02", "active": true, "configuredBy": "G", "updatedAt": at, "history": [], "carried": [] });
    for (k, v) in extra.as_object().unwrap() {
        c[k] = v.clone();
    }
    c
}

fn take(m: &mut AppModel, c: &Value) -> Value {
    let out = m.act(Card::Circle, json!({ "pocketMoney": { "op": "incoming", "raw": c.to_string(), "now": NOW } })).unwrap();
    assert!(out.get("need").is_none(), "{out}");
    out
}

#[test]
fn a_bent_config_is_never_taken() {
    let (mut m, store) = rig();
    for bent in [
        cfg("2026-11-01T00:00:00.000Z", json!({ "amountCents": 100_001 })),
        cfg("2026-11-01T00:00:00.000Z", json!({ "amountCents": 0.5 })),
        cfg("2026-11-01T00:00:00.000Z", json!({ "rhythm": "daily" })),
        cfg("2026-11-01T00:00:00.000Z", json!({ "weekday": -1 })),
        cfg("2026-11-01T00:00:00.000Z", json!({ "startDate": "1930-01-06" })),
        cfg("2026-11-01T00:00:00.000Z", json!({ "active": 1 })),
        cfg("2026-11-01T00:00:00.000Z", json!({ "carried": [{ "id": "EVIL", "date": "2026-02-02", "amountCents": 5 }] })),
        cfg("2026-11-01T00:00:00.000Z", json!({ "childId": "" })),
    ] {
        assert_eq!(take(&mut m, &bent)["taken"], json!(false), "{bent}");
    }
    assert!(store.get(&keys::AREGOLAND_POCKET_MONEY_CONFIG).unwrap().is_none());
    assert!(store.get(&keys::AREGOLAND_POCKET_MONEY_LEDGER).unwrap().is_none());
}

#[test]
fn a_future_stamp_or_an_older_config_never_wins() {
    let (mut m, store) = rig();
    assert_eq!(take(&mut m, &cfg("2026-11-01T00:00:00.000Z", json!({})))["taken"], json!(true));
    let before = store.get(&keys::AREGOLAND_POCKET_MONEY_CONFIG).unwrap();
    assert_eq!(take(&mut m, &cfg("2099-01-01T00:00:00.000Z", json!({ "amountCents": 99_999 })))["taken"], json!(false));
    assert_eq!(take(&mut m, &cfg("2026-10-01T00:00:00.000Z", json!({ "amountCents": 99_999 })))["taken"], json!(false));
    assert_eq!(store.get(&keys::AREGOLAND_POCKET_MONEY_CONFIG).unwrap(), before);
}

#[test]
fn lifting_writes_each_carried_record_once() {
    let (mut m, store) = rig();
    let c = cfg("2026-11-01T00:00:00.000Z", json!({ "carried": [{ "id": "pm-K-2026-01-05", "date": "2026-01-05", "amountCents": 250 }] }));
    for _ in 0..5 {
        take(&mut m, &c);
    }
    let ledger: Value = serde_json::from_slice(&store.get(&keys::AREGOLAND_POCKET_MONEY_LEDGER).unwrap().unwrap()).unwrap();
    assert_eq!(ledger.as_array().unwrap().len(), 1);
    assert_eq!(ledger[0]["id"], json!("pmk-pm-K-2026-01-05-250"));
}

#[test]
fn bent_questions_are_refused() {
    let (mut m, _) = rig();
    for q in [json!({ "q": "config", "child": "K" }), json!({ "q": "unassigned" }), json!({ "q": "configs", "x": 1 })] {
        assert!(m.query(Card::Circle, json!({ "pocketMoney": q.clone() })).is_err(), "{q}");
    }
    for a in [json!({ "op": "incoming", "raw": "not json", "now": NOW }), json!({ "op": "set", "args": "{}", "aliases": [], "today": "2026-11-10" }), json!({ "op": "lift", "child": "K" })] {
        assert!(m.act(Card::Circle, json!({ "pocketMoney": a.clone() })).is_err(), "{a}");
    }
}
