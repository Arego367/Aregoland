//! Attacks on the task rewards (3897ad): what a guardian, another own device
//! or a forged settings value can send.
//!
//! * A guardian's value that is not exactly `{enabled, preset, scheme}` within
//!   its bounds is not understood — a `ledger` in it, an unknown field, a
//!   bonus out of range, more than 512 characters: nothing is clamped into
//!   a value the guardian did not send.
//! * Applying a guardian's value never touches the child's frozen weeks.
//! * A value from another device never shrinks a frozen week, nor drops one.
//! * A forged ledger stays bounded: counts capped, only Mondays, at most 520
//!   single weeks however many arrive.
//! * A done day in the future (a clock set ahead) gives no week bonus.

mod people_rig;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, Rig};
use serde_json::{json, Value};

const KEY: &str = "aregoland_reward_config";

fn run(r: &mut Rig, act: bool, q: &str, args: Value) -> Result<Value, CoreError> {
    let c = json!({ "tasks": { "q": q, "args": args.to_string() } });
    let out = if act { r.m.act(Card::Day, c)? } else { r.m.query(Card::Day, c)? };
    Ok(serde_json::from_str::<Value>(out.as_str().unwrap()).unwrap()["v"]["ret"].clone())
}

fn stored(r: &Rig) -> Value {
    serde_json::from_str(&String::from_utf8(r.store.inner.get(&LocalKey::known(KEY).unwrap()).unwrap().unwrap()).unwrap()).unwrap()
}

fn weeks(n: usize) -> Vec<Value> {
    (0..n).map(|i| {
        // Mondays from 2015-01-05 on.
        let ms = 1_420_416_000_000_i64 + (i as i64) * 7 * 86_400_000;
        json!({ "w": aregoland_core::js::iso(ms)[..10].to_string(), "tasks": 3, "days": 6, "bonus": 5, "goal": 6 })
    }).collect()
}

#[test]
fn a_guardian_value_out_of_shape_is_not_understood() {
    let mut r = rig();
    let long = format!("{{\"enabled\":true,\"preset\":\"push\",\"scheme\":{{\"weeklyBonus\":5,\"weeklyGoalDays\":6}}{}}}", " ".repeat(500));
    for raw in [
        json!("{\"enabled\":true,\"preset\":\"push\",\"ledger\":{\"weeks\":[]}}"),
        json!("{\"enabled\":true,\"preset\":\"custom\",\"scheme\":{\"weeklyBonus\":10000,\"weeklyGoalDays\":6}}"),
        json!("{\"enabled\":true,\"preset\":\"custom\",\"scheme\":{\"weeklyBonus\":-1,\"weeklyGoalDays\":6}}"),
        json!("{\"enabled\":true,\"preset\":\"custom\",\"scheme\":{\"weeklyBonus\":5,\"weeklyGoalDays\":8}}"),
        json!("{\"enabled\":\"true\",\"preset\":\"push\"}"),
        json!("{\"enabled\":true,\"preset\":\"push\",\"admin\":true}"),
        json!({ "enabled": true, "preset": "push", "ledger": {} }),
        Value::String(long),
    ] {
        assert_eq!(run(&mut r, false, "rwParseGuardian", json!({ "raw": raw })).unwrap(), Value::Null, "{raw}");
    }
}

#[test]
fn a_guardian_value_keeps_the_childs_weeks() {
    let mut r = rig();
    let ledger = json!({ "weeks": weeks(3) });
    r.store.raw_put(&LocalKey::known(KEY).unwrap(), Some(&json!({ "enabled": true, "preset": "gentle", "scheme": { "weeklyBonus": 5, "weeklyGoalDays": 6 }, "ledger": ledger }).to_string()));
    run(&mut r, true, "rwApplyGuardian", json!({ "s": { "enabled": false, "preset": "custom", "scheme": { "weeklyBonus": 0, "weeklyGoalDays": 1 } } })).unwrap();
    assert_eq!(stored(&r)["ledger"], ledger);
    assert_eq!(stored(&r)["enabled"], false);
}

#[test]
fn another_device_never_shrinks_a_frozen_week() {
    let mut r = rig();
    let mine = json!({ "weeks": weeks(2) });
    r.store.raw_put(&LocalKey::known(KEY).unwrap(), Some(&json!({ "enabled": true, "preset": "gentle", "scheme": { "weeklyBonus": 5, "weeklyGoalDays": 6 }, "ledger": mine }).to_string()));
    let mut shrunk = weeks(1);
    shrunk[0]["tasks"] = json!(0);
    shrunk[0]["days"] = json!(0);
    shrunk[0]["bonus"] = json!(500);
    run(&mut r, true, "rwApplyIncoming", json!({ "value": { "enabled": true, "preset": "gentle", "ledger": { "weeks": shrunk } } })).unwrap();
    assert_eq!(stored(&r)["ledger"], mine, "the larger state and the first scheme stay; no week dropped");
}

#[test]
fn a_forged_ledger_stays_bounded() {
    let mut r = rig();
    let mut many = weeks(2000);
    many[0] = json!({ "w": "2015-01-06", "tasks": 1e300, "days": 1e9, "bonus": 1e9, "goal": -5 });
    many[1]["tasks"] = json!(1e300);
    let out = run(&mut r, false, "rwNormalizeLedger", json!({ "raw": { "weeks": many } })).unwrap();
    let ws = out["weeks"].as_array().unwrap();
    assert_eq!(ws.len(), 520, "at most 520 single weeks");
    assert!(out["carry"]["tasks"].as_f64().unwrap() <= 10_000_000.0, "the sum is capped: {}", out["carry"]);
    for w in ws {
        assert!(w["tasks"].as_f64().unwrap() <= 100_000.0 && w["days"].as_f64().unwrap() <= 7.0 && w["bonus"].as_f64().unwrap() <= 500.0, "{w}");
    }
}

#[test]
fn a_done_day_in_the_future_gives_no_bonus() {
    let mut r = rig();
    let activity: serde_json::Map<String, Value> = (22..=28).map(|d| (format!("2026-10-{d}"), json!(1))).collect();
    let got = run(&mut r, false, "rwCompute", json!({ "activity": activity, "scheme": { "weeklyBonus": 5, "weeklyGoalDays": 1 }, "today": "2026-10-21" })).unwrap();
    assert_eq!(got["bonusPoints"], json!(0), "{got}");
    assert_eq!(got["totalTasks"], json!(0), "{got}");
}
