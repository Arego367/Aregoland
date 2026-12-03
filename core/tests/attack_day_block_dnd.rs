//! Attacks on card 5's block do-not-disturb (4460aw,
//! `core/src/cards/day/block_dnd.rs`): a muted chat and the quiet hours are
//! silent whatever the block says, a whitelisted sender is never held back
//! by the block, a clock outside the day finds no block, a type's own name
//! never hides behind a key, a long whitelist is read once.

mod people_rig;

use aregoland_core::doors::LocalKey;
use aregoland_core::viewmodel::Card;
use people_rig::rig;
use serde_json::{json, Value};

fn ask(r: &people_rig::Rig, q: &str, args: Value) -> Value {
    let c = json!({ "blocks": { "q": q, "args": args.to_string() } });
    let t = r.m.query(Card::Day, c).expect("an answer");
    serde_json::from_str::<Value>(t.as_str().unwrap()).unwrap()["v"].clone()
}

fn monday(hours: u32, minutes: u32) -> Value {
    json!({ "year": 2026, "month": 9, "date": 26, "day": 1, "hours": hours, "minutes": minutes })
}

fn seeded(whitelist: Value) -> people_rig::Rig {
    let r = rig();
    let blocks = json!([{ "id": "b", "name": "B", "daysOfWeek": [0], "startTime": "08:00", "endTime": "18:00", "priority": 0,
        "doNotDisturb": { "enabled": true, "allowedContacts": whitelist, "notificationMode": "normal" } }]);
    r.store.raw_put(&LocalKey::known("aregoland_calendar_time_blocks").unwrap(), Some(&blocks.to_string()));
    r
}

#[test]
fn muted_and_quiet_are_silent_whatever_the_block() {
    let r = seeded(json!(["c1"]));
    for (muted, quiet) in [(true, false), (false, true), (true, true)] {
        for dev in [json!("c1"), json!("c2"), Value::Null] {
            let got = ask(&r, "effective", json!({ "muted": muted, "quiet": quiet, "clock": monday(9, 0), "deviceId": dev }));
            assert_eq!(got, json!("silent"), "muted {muted} quiet {quiet} {dev}");
        }
    }
    assert_eq!(ask(&r, "effective", json!({ "muted": false, "quiet": false, "clock": monday(9, 0), "deviceId": "c2" })), json!("normal"));
}

#[test]
fn a_whitelisted_sender_passes_and_odd_clocks_find_nothing() {
    let r = seeded(json!(["c1"]));
    assert_eq!(ask(&r, "senderBlock", json!({ "clock": monday(9, 0), "deviceId": "c1" })), Value::Null);
    for clock in [monday(24, 0), monday(18, 0), json!({}), json!({ "year": 2026, "month": 9, "date": 26, "day": 7, "hours": 9, "minutes": 0 })] {
        assert_eq!(ask(&r, "activeAt", json!({ "clock": clock })), Value::Null, "{clock}");
    }
    assert_eq!(ask(&r, "typeLabel", json!({ "def": { "id": "x", "name": " Eigen ", "i18nKey": "k" } })), json!({ "text": "Eigen" }));
}

#[test]
fn a_long_whitelist() {
    let list: Vec<Value> = (0..20_000).map(|i| json!(format!("d{i}"))).collect();
    let r = seeded(Value::Array(list));
    let started = std::time::Instant::now();
    assert_eq!(ask(&r, "senderBlock", json!({ "clock": monday(9, 0), "deviceId": "d19999" })), Value::Null);
    assert_eq!(ask(&r, "senderBlock", json!({ "clock": monday(9, 0), "deviceId": "x" })), json!("normal"));
    assert!(started.elapsed().as_secs() < 30, "{:?}", started.elapsed());
}
