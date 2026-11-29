//! Attacks on card 11's German public holidays (4460d). A plan's state comes
//! from the timetable record, which the group's members sync — foreign. What
//! must hold:
//!
//! 1. A year outside the Date range ends: Buß- und Bettag no longer walks
//!    back for ever (the web hung there), whatever the year.
//! 2. Only the 16 states have holidays — no prototype name, no case variant.
//! 3. For every year of the Gregorian calendar the list is sane: Easter
//!    between 22 March and 25 April, Good Friday a Friday, Whit Monday and
//!    Easter Monday Mondays, Buß- und Bettag a Wednesday from 16 to 22
//!    November, every date in its year, sorted, no holiday twice (a date may be two:
//!    Ascension on 1 May).
//! 4. Random values never panic.

use std::time::Instant;

use serde_json::{json, Value};

#[path = "vectors_german_holidays.rs"]
#[allow(dead_code)]
mod vectors;
use vectors::{ask, model};

fn holidays(m: &aregoland_core::viewmodel::AppModel, state: Value, year: Value) -> Vec<(String, String)> {
    ask(m, json!({ "q": "holidays", "state": state, "year": year }))
        .as_array()
        .unwrap()
        .iter()
        .map(|h| (h["date"].as_str().unwrap().to_string(), h["key"].as_str().unwrap().to_string()))
        .collect()
}

/// Day of the week of `YYYY-MM-DD` (0 = Sunday), by Zeller.
fn weekday(date: &str) -> u32 {
    let p: Vec<i64> = date.split('-').map(|x| x.parse().unwrap()).collect();
    let (mut y, mut m, d) = (p[0], p[1], p[2]);
    if m < 3 {
        m += 12;
        y -= 1;
    }
    let h = (d + 13 * (m + 1) / 5 + y + y / 4 - y / 100 + y / 400) % 7;
    ((h + 6) % 7) as u32
}

#[test]
fn far_years_end() {
    let m = model();
    let t = Instant::now();
    for y in [json!(1e21), json!(-1e21), json!(1e300), json!(9_007_199_254_740_992u64), json!(300_000), json!(-300_000)] {
        let h = holidays(&m, json!("SN"), y.clone());
        assert!(h.iter().any(|(_, k)| k == "Repentance"), "{y}");
    }
    assert!(t.elapsed().as_secs() < 5, "{:?}", t.elapsed());
}

#[test]
fn only_the_sixteen() {
    let m = model();
    for s in [json!("toString"), json!("__proto__"), json!("constructor"), json!("bw"), json!("BW "), json!("XX"), json!(""), json!(["BW"]), json!({ "BW": 1 }), json!(5), Value::Null] {
        assert!(holidays(&m, s.clone(), json!(2026)).is_empty(), "{s}");
    }
}

#[test]
fn every_gregorian_year_is_sane() {
    let m = model();
    for state in ["BW", "BY", "BE", "BB", "HB", "HH", "HE", "MV", "NI", "NW", "RP", "SL", "SN", "ST", "SH", "TH"] {
        for y in 1583..=4099 {
            let h = holidays(&m, json!(state), json!(y));
            let dates: Vec<&str> = h.iter().map(|(d, _)| d.as_str()).collect();
            // Sorted; a date may stand twice (Ascension on 1 May, as in 2008), a holiday not.
            assert!(dates.windows(2).all(|w| w[0] <= w[1]), "{state} {y}: sorted: {dates:?}");
            let mut keys: Vec<&str> = h.iter().map(|(_, k)| k.as_str()).collect();
            keys.sort_unstable();
            assert!(keys.windows(2).all(|w| w[0] != w[1]), "{state} {y}: a holiday twice");
            assert!(dates.iter().all(|d| d.starts_with(&format!("{y}-"))), "{state} {y}");
            for (d, k) in &h {
                match k.as_str() {
                    "GoodFriday" => assert_eq!(weekday(d), 5, "{state} {y} {d}"),
                    "EasterMonday" | "WhitMonday" => assert_eq!(weekday(d), 1, "{state} {y} {k} {d}"),
                    "Ascension" | "CorpusChristi" => assert_eq!(weekday(d), 4, "{state} {y} {k} {d}"),
                    "Repentance" => {
                        assert_eq!(weekday(d), 3, "{y} {d}");
                        let day: u32 = d[d.len() - 2..].parse().unwrap();
                        assert!(d[5..7] == *"11" && (16..=22).contains(&day), "{y} {d}");
                    }
                    _ => {}
                }
            }
            if state == "BY" {
                let e = ask(&m, json!({ "q": "easter", "year": y }));
                let (mo, da) = (e[0].as_u64().unwrap(), e[1].as_u64().unwrap());
                assert!((mo == 3 && da >= 22) || (mo == 4 && da <= 25), "{y}: {mo}-{da}");
            }
        }
    }
}

#[test]
fn random_values_never_panic() {
    let m = model();
    let vals = [json!(null), json!(true), json!("SN"), json!(2026), json!(-0.0), json!(1e308), json!(-1e308), json!(2.5), json!([2026]), json!({ "y": 1 }), json!("2026")];
    for (i, a) in vals.iter().enumerate() {
        for b in &vals[i..] {
            let _ = ask(&m, json!({ "q": "holidays", "state": a, "year": b }));
            let _ = ask(&m, json!({ "q": "holidays", "state": "SN", "year": b }));
            let _ = ask(&m, json!({ "q": "easter", "year": a }));
        }
    }
    let _ = ask(&m, json!({ "q": "holidays" }));
    let _ = ask(&m, json!({ "q": "easter" }));
}
