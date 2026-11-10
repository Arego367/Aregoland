//! Attacks on card 11's credit questions (cover 4456, piece 4456h): a
//! received schedule decides how much pocket money a child is credited, so a
//! schedule from the far past must not write thousands of credits, a history
//! that is too long or starts before 2026 is refused, a day counts once
//! whatever two lists say, an older received schedule never overrides a newer
//! one, and the JSON face refuses bent questions.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_794_312_000_000) };
    AppModel::new(cx)
}

fn ask(m: &AppModel, q: Value) -> Value {
    let out = m.query(Card::Circle, json!({ "credit": q.clone() })).unwrap_or_else(|e| panic!("{q}: {e}"));
    assert!(out.get("need").is_none(), "{q} asked the web: {out}");
    out
}

fn t(v: Value) -> String {
    v.to_string()
}

#[test]
fn a_far_rule_writes_at_most_5000_dates() {
    let m = rig();
    let out = ask(&m, json!({ "q": "datesBetween", "rule": t(json!({ "rhythm": "weekly", "weekday": 1 })), "from": t(json!("1930-01-01")), "until": t(json!("2026-11-10")) }));
    let dates: Vec<String> = serde_json::from_str(out.as_str().unwrap()).unwrap();
    assert_eq!(dates.len(), 5000);
}

#[test]
fn a_bent_history_is_refused() {
    let m = rig();
    let period = |from: &str, until: &str| json!({ "from": from, "until": until, "amountCents": 5, "rhythm": "weekly", "weekday": 1 });
    for c in [
        json!({ "startDate": "2026-04-06", "history": vec![period("2026-01-05", "2026-01-12"); 5001] }),
        json!({ "startDate": "2026-04-06", "history": [period("1930-01-06", "2026-01-12")] }),
        json!({ "startDate": "1930-01-06" }),
        json!({ "startDate": "2026-04-06", "carried": [{ "id": "pm-K-x", "date": "1930-01-06", "amountCents": 5 }] }),
        json!({ "startDate": "2026-04-06", "carried": [{ "id": "EVIL", "date": "2026-02-02", "amountCents": 5 }] }),
        json!({ "startDate": "2026-04-06", "history": [{ "from": "2026-01-05", "until": "2026-01-12", "amountCents": 1e9, "rhythm": "weekly", "weekday": 1 }] }),
    ] {
        assert_eq!(ask(&m, json!({ "q": "validHistory", "c": t(c.clone()), "prefix": t(json!("pm-K-")) })), json!(false), "{c}");
    }
}

#[test]
fn a_day_counts_once() {
    let m = rig();
    let a = json!([{ "id": "b", "date": "2026-03-02", "amountCents": 100 }, { "id": "b", "date": "2026-03-02", "amountCents": 200 }]);
    let b = json!([{ "id": "a", "date": "2026-03-02", "amountCents": 1 }]);
    let out = ask(&m, json!({ "q": "mergeCarried", "a": t(a), "b": t(b) }));
    let merged: Value = serde_json::from_str(out.as_str().unwrap()).unwrap();
    assert_eq!(merged, json!([{ "id": "a", "date": "2026-03-02", "amountCents": 1 }]));
}

#[test]
fn an_older_schedule_never_overrides_a_newer_one() {
    let m = rig();
    let s = |at: &str, amount: i64| json!({ "active": true, "rhythm": "weekly", "weekday": 1, "startDate": "2026-04-06", "amountCents": amount, "history": [], "carried": [], "updatedAt": at });
    let out = ask(&m, json!({ "q": "mergeIncoming", "local": t(s("2026-11-10T10:00:00.000Z", 500)), "remote": t(s("2026-11-09T10:00:00.000Z", 99_999)), "now": t(json!(1_794_312_000_000i64)) }));
    assert_eq!(out, Value::Null, "nothing to take");
}

#[test]
fn bent_questions_are_refused() {
    let m = rig();
    for q in [json!({ "q": "steal" }), json!({ "q": "datesBetween", "rule": 5 }), json!({ "q": "creditId", "child": t(json!("K")), "date": t(json!("d")), "extra": "x" }), json!({ "q": "scheduled", "schedule": "not json", "today": t(json!("2026-01-01")) })] {
        assert!(m.query(Card::Circle, json!({ "credit": q.clone() })).is_err(), "{q}");
    }
}
