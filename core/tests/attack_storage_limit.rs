//! Attacks on how full this device may get (4933h, card App part
//! `storagelimit`): stored texts that try to read as a limit or as none
//! without saying so, numbers that try to slip a copy past the limit or a
//! file past the device, a key store that is full while the estimate says
//! room, a notice that tries to nag, and broken questions — the core
//! answers the safe way or refuses, and never panics.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "storagelimit": { "q": q, "a": a.to_string() } })).map_err(|e| e.to_string())
}

const MB: f64 = 1024.0 * 1024.0;
const GB: f64 = 1024.0 * MB;

#[test]
fn only_real_positive_numbers_are_a_limit() {
    let m = core();
    for raw in ["unlimited", "", " ", "0", "-0", "-1", "NaN", "Infinity", "1e400", "-1e400", "abc", "__proto__", "1_000", "0b2", "١٢", "none"] {
        assert_eq!(ask(&m, "limitOf", json!({ "raw": raw })).unwrap(), Value::Null, "{raw:?} must be no limit");
    }
    assert_eq!(ask(&m, "limitOf", json!({ "raw": null })).unwrap(), Value::Null);
    assert_eq!(ask(&m, "limitOf", json!({ "raw": "2147483648" })).unwrap(), json!("2147483648"));
    assert_eq!(ask(&m, "limitOf", json!({ "raw": "0.5" })).unwrap(), json!("0.5"));
    // what is written reads back to the same limit.
    for b in ["1", "42", "2147483648", "1e+21"] {
        let raw = ask(&m, "rawOf", json!({ "bytes": b })).unwrap();
        assert_eq!(ask(&m, "limitOf", json!({ "raw": raw })).unwrap(), json!(b));
    }
    assert_eq!(ask(&m, "rawOf", json!({ "bytes": null })).unwrap(), json!("unlimited"));
    assert_eq!(ask(&m, "rawOf", json!({ "bytes": "1.9" })).unwrap(), json!("1"));
}

#[test]
fn no_large_copy_slips_past_the_limit() {
    let m = core();
    let skip = |incoming: f64, usage: Option<f64>, limit: Option<f64>| {
        let t = |v: Option<f64>| v.map(|n| n.to_string());
        ask(&m, "skipCopy", json!({ "incoming": incoming.to_string(), "usage": t(usage), "limit": t(limit) })).unwrap()
    };
    // exactly 90 % with a large file is already left out.
    assert_eq!(skip(MB, Some(0.9 * 2.0 * GB - MB), Some(2.0 * GB)), json!(true));
    assert_eq!(skip(MB, Some(0.9 * 2.0 * GB - MB - 1.0), Some(2.0 * GB)), json!(false));
    // already past the limit: every large file is left out.
    assert_eq!(skip(5.0 * MB, Some(3.0 * GB), Some(2.0 * GB)), json!(true));
    // a small file never is, a missing limit or usage never is.
    assert_eq!(skip(MB - 1.0, Some(3.0 * GB), Some(2.0 * GB)), json!(false));
    assert_eq!(skip(5.0 * MB, None, Some(2.0 * GB)), json!(false));
    assert_eq!(skip(5.0 * MB, Some(3.0 * GB), None), json!(false));
    assert_eq!(skip(5.0 * MB, Some(3.0 * GB), Some(0.0)), json!(false));
    assert_eq!(skip(5.0 * MB, Some(3.0 * GB), Some(-1.0)), json!(false));
}

#[test]
fn near_and_over_come_at_their_shares() {
    let m = core();
    let p = |usage: &str, limit: &str| ask(&m, "pressure", json!({ "usage": usage, "limit": limit })).unwrap();
    assert_eq!(p("899", "1000"), json!({ "ratio": "0.899", "near": false, "over": false }));
    assert_eq!(p("900", "1000"), json!({ "ratio": "0.9", "near": true, "over": false }));
    assert_eq!(p("999", "1000"), json!({ "ratio": "0.999", "near": true, "over": false }));
    assert_eq!(p("1000", "1000"), json!({ "ratio": "1", "near": true, "over": true }));
    // no limit, a limit of nothing, no usage: nothing is claimed.
    for (usage, limit) in [(json!("5000"), Value::Null), (json!("5000"), json!("0")), (json!("5000"), json!("-1")), (Value::Null, json!("1000"))] {
        assert_eq!(ask(&m, "pressure", json!({ "usage": usage, "limit": limit })).unwrap(), json!({ "ratio": null, "near": false, "over": false }));
    }
}

#[test]
fn a_full_key_store_is_tight_whatever_the_estimate_says() {
    let m = core();
    for (usage, quota) in [(Value::Null, Value::Null), (json!("0"), json!("10")), (json!("NaN"), json!("0"))] {
        assert_eq!(ask(&m, "tight", json!({ "full": true, "usage": usage, "quota": quota })).unwrap(), json!(true));
    }
    let t = |usage: &str, quota: &str| ask(&m, "tight", json!({ "full": false, "usage": usage, "quota": quota })).unwrap();
    assert_eq!(t("9", "10"), json!(true));
    assert_eq!(t("8.99", "10"), json!(false));
    assert_eq!(t("9", "0"), json!(false), "no division by nothing");
    assert_eq!(t("9", "-1"), json!(false));
}

#[test]
fn a_file_too_large_for_the_device_never_starts() {
    let m = core();
    let fit = |size: &str, limit: Value, quota: Value| ask(&m, "fit", json!({ "size": size, "limit": limit, "quota": quota })).unwrap();
    assert_eq!(fit("2147483649", json!("2147483648"), json!("10737418240")), json!({ "reason": "limit", "capacityBytes": "2147483648" }));
    assert_eq!(fit("2147483648", json!("2147483648"), json!("10737418240")), Value::Null, "exactly the limit fits");
    assert_eq!(fit("11811160064", Value::Null, json!("10737418240")), json!({ "reason": "device", "capacityBytes": "10737418240" }));
    // the limit is named first, even when the device is smaller.
    assert_eq!(fit("20000", json!("100"), json!("10")), json!({ "reason": "limit", "capacityBytes": "100" }));
    // nothing to say: no size, nonsense, an unknown or empty quota.
    for size in ["0", "-1", "NaN", "Infinity", "-Infinity", "junk"] {
        assert_eq!(fit(size, json!("1"), json!("1")), Value::Null, "{size}");
    }
    assert_eq!(fit("5", Value::Null, json!("0")), Value::Null);
    assert_eq!(fit("5", Value::Null, json!("NaN")), Value::Null);
}

#[test]
fn the_notice_never_nags() {
    let m = core();
    let due = |now: &str, last: &str, count: &str| ask(&m, "noticeDue", json!({ "now": now, "last": last, "count": count })).unwrap();
    assert_eq!(due("1000", "0", "0"), json!(true), "first time");
    assert_eq!(due("600999", "1000", "1"), json!(false), "within ten minutes");
    assert_eq!(due("601000", "1000", "1"), json!(true));
    for count in ["3", "4", "1e9", "Infinity"] {
        assert_eq!(due("99999999999", "1", count), json!(false), "after three: {count}");
    }
    let warn = |now: &str, last: &str| ask(&m, "warnDue", json!({ "now": now, "last": last })).unwrap();
    assert_eq!(warn("599999", "0"), json!(false));
    assert_eq!(warn("600000", "0"), json!(true));
    let refresh = |now: &str, last: &str| ask(&m, "refreshDue", json!({ "now": now, "last": last })).unwrap();
    assert_eq!(refresh("19999", "0"), json!(false));
    assert_eq!(refresh("20000", "0"), json!(true));
}

#[test]
fn every_key_lands_in_one_group_and_the_sums_hold() {
    let m = core();
    let g = ask(&m, "groups", json!({ "entries": [["aregoland_space_chat_x", "10"], ["aregoland_chat", "5"], ["zzz", "100"], ["aregoland_vault", "1"]] })).unwrap();
    assert_eq!(
        g,
        json!([
            { "labelKey": "settings.storageLimit.groupOther", "chars": 101 },
            { "labelKey": "settings.storageLimit.groupChats", "chars": 15 },
        ])
    );
}

#[test]
fn sizes_for_people() {
    let m = core();
    let f = |b: &str| ask(&m, "format", json!({ "bytes": b })).unwrap();
    for (b, want) in [("0", "0 B"), ("-5", "0 B"), ("NaN", "0 B"), ("Infinity", "0 B"), ("junk", "0 B"), ("512", "512 B"), ("1536", "1.5 KB"), ("1073741824", "1 GB")] {
        assert_eq!(f(b), json!(want), "{b}");
    }
}

#[test]
fn broken_questions_are_refused() {
    let m = core();
    let bad = [
        json!({ "storagelimit": { "q": "nope", "a": "{}" } }),
        json!({ "storagelimit": { "q": "limitOf", "a": "not json" } }),
        json!({ "storagelimit": { "q": "limitOf", "a": "[]" } }),
        json!({ "storagelimit": { "q": "limitOf", "a": "{\"raw\":5}" } }),
        json!({ "storagelimit": { "q": "skipCopy", "a": "{\"incoming\":5}" } }),
        json!({ "storagelimit": { "q": "skipCopy", "a": "{}" } }),
        json!({ "storagelimit": { "q": "tight", "a": "{\"full\":\"yes\"}" } }),
        json!({ "storagelimit": { "q": "groups", "a": "{\"entries\":[[\"k\",3]]}" } }),
        json!({ "storagelimit": { "q": "groups", "a": "{\"entries\":{}}" } }),
        json!({ "storagelimit": { "q": "groups", "a": "{\"entries\":[[\"k\"]]}" } }),
        json!({ "storagelimit": { "q": "pressure", "a": "{\"usage\":[1]}" } }),
        json!({ "storagelimit": { "q": "format", "a": "{}" } }),
        json!({ "storagelimit": { "q": "format", "a": "{}", "x": 1 } }),
        json!({ "storagelimit": { "a": "{}" } }),
    ];
    for q in bad {
        assert!(m.query(Card::App, q.clone()).is_err(), "{q}");
    }
}
